import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as FirebaseAi from 'firebase/ai';

/** Script for one fake cloud/device call. */
interface Script {
  chunks: string[];
  /** ms before each chunk (default 1). */
  gaps?: number[];
  usage?: { promptTokenCount: number; candidatesTokenCount: number; thoughtsTokenCount?: number };
  /** Throw this from generateContentStream (before any chunk). */
  error?: Error;
  /** Break the stream with this error just before chunk `failAt`. */
  failAt?: number;
  /** ms before the first chunk (the real SDK resolves the stream call then). */
  openDelay?: number;
  /** Fail after openDelay instead of streaming. */
  openError?: Error;
  source?: 'in_cloud' | 'on_device';
}

const state = vi.hoisted(() => ({
  scripts: [] as Script[],
  calls: [] as { mode: string; request: { generationConfig?: unknown } }[],
  aborted: 0,
}));

vi.mock('firebase/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof FirebaseAi>();
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  return {
    ...actual,
    getGenerativeModel: (_ai: unknown, params: { mode: string }) => ({
      async generateContentStream(
        request: { generationConfig?: unknown },
        opts?: { signal?: AbortSignal },
      ) {
        state.calls.push({ mode: params.mode, request });
        const script = state.scripts.shift()!;
        if (script.error) throw script.error;
        if (script.openDelay || script.openError) {
          await new Promise<void>((ok, ko) => {
            const t = setTimeout(ok, script.openDelay ?? 0);
            opts?.signal?.addEventListener('abort', () => {
              clearTimeout(t);
              state.aborted++;
              ko(new Error('aborted while opening'));
            });
          });
          if (script.openError) throw script.openError;
        }
        let finish!: () => void;
        let breakOff!: (e: unknown) => void;
        const finished = new Promise<void>((ok, ko) => {
          finish = ok;
          breakOff = ko;
        });
        finished.catch(() => {});
        async function* stream() {
          for (let i = 0; i < script.chunks.length; i++) {
            await sleep(script.gaps?.[i] ?? 1);
            if (script.failAt === i) {
              const e = new Error('stream broke');
              breakOff(e);
              throw e;
            }
            if (opts?.signal?.aborted) {
              state.aborted++;
              const e = new Error('aborted');
              breakOff(e);
              throw e;
            }
            const last = i === script.chunks.length - 1;
            yield {
              text: () => script.chunks[i]!,
              usageMetadata: last ? script.usage : undefined,
            };
          }
          finish();
        }
        const response = finished.then(() => ({
          text: () => script.chunks.join(''),
          inferenceSource: script.source ?? 'in_cloud',
          usageMetadata: undefined, // the real SDK's aggregation drops it
        }));
        return { stream: stream(), response };
      },
      async generateContent(request: { generationConfig?: unknown }) {
        state.calls.push({ mode: params.mode, request });
        const script = state.scripts.shift()!;
        if (script.error) throw script.error;
        return {
          response: {
            text: () => script.chunks.join(''),
            inferenceSource: script.source ?? 'in_cloud',
            usageMetadata: script.usage,
          },
        };
      },
    }),
  };
});

const { createFirebaseAdapter } = await import('../src/adapter');

beforeEach(() => {
  state.scripts = [];
  state.calls = [];
  state.aborted = 0;
});

const ai = {} as never;
const req = { system: 'Be brief.', prompt: 'Hi', allowFallback: false, label: 'answer' as const };

describe('cloud calls', () => {
  it('use ONLY_IN_CLOUD and read token counts from the last chunk', async () => {
    state.scripts.push({
      chunks: ['Hel', 'lo'],
      usage: { promptTokenCount: 12, candidatesTokenCount: 3, thoughtsTokenCount: 7 },
    });
    const a = createFirebaseAdapter(ai, { logTimings: false });
    const res = await a.run('cloud', req);
    expect(state.calls[0]!.mode).toBe('only_in_cloud');
    expect(res).toMatchObject({
      text: 'Hello',
      servedBy: 'IN_CLOUD',
      inputTokens: 12,
      outputTokens: 3,
    });
    expect(a.callLog()[0]).toMatchObject({ inputTokens: 12, outputTokens: 3, thoughtTokens: 7 });
  });

  it('retry once without thinking when the model rejects the setting', async () => {
    state.scripts.push({ chunks: [], error: new Error('Thinking budget 0 is not supported') });
    state.scripts.push({ chunks: ['ok'] });
    state.scripts.push({ chunks: ['again'] });
    const a = createFirebaseAdapter(ai, { cloudThinking: () => 'off', logTimings: false });
    expect((await a.run('cloud', req)).text).toBe('ok');
    expect(state.calls[0]!.request.generationConfig).toEqual({
      thinkingConfig: { thinkingBudget: 0 },
    });
    expect(state.calls[1]!.request.generationConfig).toBeUndefined();
    // Remembered: the next call doesn't send it at all.
    await a.run('cloud', req);
    expect(state.calls[2]!.request.generationConfig).toBeUndefined();
    expect(a.callLog()[0]!.thinking).toBe('rejected:off');
  });

  it('surface non-thinking errors', async () => {
    state.scripts.push({ chunks: [], error: new Error('503 unavailable') });
    const a = createFirebaseAdapter(ai, { cloudThinking: () => 'minimal', logTimings: false });
    await expect(a.run('cloud', req)).rejects.toThrow('503');
    expect(a.callLog()[0]!.error).toBe('503 unavailable');
  });
});

describe('validateThinking', () => {
  it('disables a rejected setting for that model', async () => {
    state.scripts.push({ chunks: [], error: new Error('thinking_budget is invalid') });
    state.scripts.push({ chunks: ['fine'] });
    const a = createFirebaseAdapter(ai, { cloudThinking: () => 'off', logTimings: false });
    expect(await a.validateThinking()).toMatchObject({ ok: false, setting: 'off' });
    await a.run('cloud', req);
    expect(state.calls[1]!.request.generationConfig).toBeUndefined();
  });

  it('accepts a working setting, and skips the probe for the model default', async () => {
    state.scripts.push({ chunks: ['OK'] });
    const a = createFirebaseAdapter(ai, { cloudThinking: () => 'minimal', logTimings: false });
    expect(await a.validateThinking()).toMatchObject({ ok: true });
    const b = createFirebaseAdapter(ai, { cloudThinking: () => '', logTimings: false });
    expect(await b.validateThinking()).toMatchObject({ ok: true });
    expect(state.calls).toHaveLength(1);
  });
});

describe('hedging', () => {
  it('starts a duplicate after a stall and keeps the faster one', async () => {
    state.scripts.push({ chunks: ['slow ', 'tail'], gaps: [1, 600] }); // primary stalls
    state.scripts.push({ chunks: ['fast ', 'answer'] }); // hedge
    const a = createFirebaseAdapter(ai, { cloudHedgeMs: () => 50, logTimings: false });
    const res = await a.run('cloud', req);
    expect(res.text).toBe('fast answer');
    const [hedge, primary] = a.callLog();
    expect(hedge).toMatchObject({ hedgeOf: primary!.id, outcome: 'won' });
    expect(primary).toMatchObject({ outcome: 'lost' });
    await new Promise((r) => setTimeout(r, 700));
    expect(state.aborted).toBe(1); // the loser was cancelled
  });

  it('does not hedge a stream that keeps making progress', async () => {
    state.scripts.push({ chunks: ['a', 'b', 'c'], gaps: [1, 5, 5] });
    const a = createFirebaseAdapter(ai, { cloudHedgeMs: () => 300, logTimings: false });
    expect((await a.run('cloud', req)).text).toBe('abc');
    expect(state.calls).toHaveLength(1);
  });

  it('a hedge that loses to a recovering primary is cancelled', async () => {
    state.scripts.push({ chunks: ['x', 'y'], gaps: [1, 150] });
    state.scripts.push({ chunks: ['h1', 'h2'], gaps: [1, 1500] });
    const a = createFirebaseAdapter(ai, { cloudHedgeMs: () => 30, logTimings: false });
    expect((await a.run('cloud', req)).text).toBe('xy');
    expect(a.callLog().find((c) => c.hedgeOf !== null)?.outcome).toBe('lost');
  });

  it('a failed hedge does not fail a primary that recovers', async () => {
    state.scripts.push({ chunks: ['x', 'y'], gaps: [1, 200] });
    state.scripts.push({ chunks: [], error: new Error('hedge down') });
    const a = createFirebaseAdapter(ai, { cloudHedgeMs: () => 30, logTimings: false });
    // primary still succeeds after its stall even though the hedge failed
    expect((await a.run('cloud', req)).text).toBe('xy');
  });
});

describe('first-chunk hedging', () => {
  const opts = (ttft: number, stall = 0) => ({
    cloudHedgeTtftMs: () => ttft,
    cloudHedgeMs: () => stall,
    logTimings: false,
  });

  it('starts a duplicate when the first chunk is slow, keeps the one that streams first', async () => {
    state.scripts.push({ chunks: ['slow'], openDelay: 800 });
    state.scripts.push({ chunks: ['quick'] });
    const a = createFirebaseAdapter(ai, opts(40));
    expect((await a.run('cloud', req)).text).toBe('quick');
    const [hedge, primary] = a.callLog();
    expect(hedge).toMatchObject({ hedgeOf: primary!.id, outcome: 'won' });
    expect(primary).toMatchObject({ outcome: 'lost' });
    expect(state.aborted).toBe(1);
  });

  it('does not hedge when the first chunk arrives in time', async () => {
    state.scripts.push({ chunks: ['a', 'b'], openDelay: 5 });
    const a = createFirebaseAdapter(ai, opts(300));
    expect((await a.run('cloud', req)).text).toBe('ab');
    expect(state.calls).toHaveLength(1);
  });

  it('keeps a primary that starts streaming before the hedge does', async () => {
    state.scripts.push({ chunks: ['primary'], openDelay: 80 });
    state.scripts.push({ chunks: ['hedge'], openDelay: 800 });
    const a = createFirebaseAdapter(ai, opts(30));
    expect((await a.run('cloud', req)).text).toBe('primary');
    expect(a.callLog().find((c) => c.hedgeOf !== null)?.outcome).toBe('lost');
  });

  it('uses the hedge when the primary fails while opening', async () => {
    state.scripts.push({ chunks: [], openDelay: 100, openError: new Error('upstream 500') });
    state.scripts.push({ chunks: ['saved'], openDelay: 200 });
    const a = createFirebaseAdapter(ai, opts(30));
    expect((await a.run('cloud', req)).text).toBe('saved');
  });

  it('fails with the first error when every attempt fails', async () => {
    state.scripts.push({ chunks: [], openDelay: 60, openError: new Error('first') });
    state.scripts.push({ chunks: [], openDelay: 120, openError: new Error('second') });
    const a = createFirebaseAdapter(ai, opts(20));
    await expect(a.run('cloud', req)).rejects.toThrow('first');
  });

  it('hedges at most once per call', async () => {
    // Slow open triggers the first-chunk hedge; the winner then stalls, but no second hedge.
    state.scripts.push({ chunks: ['p'], openDelay: 800 });
    state.scripts.push({ chunks: ['h1 ', 'h2'], gaps: [1, 200] });
    const a = createFirebaseAdapter(ai, opts(30, 50));
    expect((await a.run('cloud', req)).text).toBe('h1 h2');
    expect(state.calls).toHaveLength(2);
  });
});

describe('hedging failures', () => {
  it('uses the hedge when the primary breaks after stalling', async () => {
    state.scripts.push({ chunks: ['x', 'y', 'z'], gaps: [1, 400, 1], failAt: 2 });
    state.scripts.push({ chunks: ['hedge ', 'ok'] });
    const a = createFirebaseAdapter(ai, { cloudHedgeMs: () => 30, logTimings: false });
    expect((await a.run('cloud', req)).text).toBe('hedge ok');
  });

  it('rejects with the primary error when both fail', async () => {
    state.scripts.push({ chunks: ['x', 'y'], gaps: [1, 200], failAt: 1 });
    state.scripts.push({ chunks: ['h', 'i'], gaps: [1, 400], failAt: 1 });
    const a = createFirebaseAdapter(ai, { cloudHedgeMs: () => 30, logTimings: false });
    await expect(a.run('cloud', req)).rejects.toThrow('stream broke');
  });

  it('rejects at once when the primary fails before any hedge started', async () => {
    state.scripts.push({ chunks: ['x'], failAt: 0 });
    const a = createFirebaseAdapter(ai, { cloudHedgeMs: () => 500, logTimings: false });
    await expect(a.run('cloud', req)).rejects.toThrow('stream broke');
  });
});

describe('device calls', () => {
  it('use ONLY_ON_DEVICE when fallback is not allowed', async () => {
    state.scripts.push({ chunks: ['hi'], source: 'on_device' });
    const a = createFirebaseAdapter(ai, { logTimings: false });
    const res = await a.run('device', req);
    expect(state.calls[0]!.mode).toBe('only_on_device');
    expect(res.servedBy).toBe('ON_DEVICE');
  });
});
