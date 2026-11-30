import { describe, expect, it } from 'vitest';
import {
  createDownshift,
  estimateTokens,
  requiredFacts,
  staticConfig,
  type CreateDownshiftOptions,
  type DownshiftConfig,
  type DownshiftEvents,
  type TaskDefinition,
} from '../src';
import { deferred, fakeAdapter, mergedJson, triageJson, type FakeOptions } from './fake-adapter';

const tasks = {
  reply: {
    system: 'You reply to customers.',
    checks: [requiredFacts(({ input }) => (input.includes('kurta') ? ['₹1,299'] : []))],
  },
  bare: { system: 'No checks.' },
  retrieved: {
    system: 'Retrieves.',
    deviceContext: (input: string) => (input.includes('kurta') ? 'kurta: ₹1,299' : 'none'),
  },
  brokenRetriever: {
    system: 'Broken.',
    deviceContext: () => {
      throw new Error('index missing');
    },
  },
  structured: {
    system: 'Extract.',
    schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
  },
} satisfies Record<string, TaskDefinition>;

function setup(
  fake: FakeOptions = {},
  config: Partial<DownshiftConfig> = {},
  extra: Partial<CreateDownshiftOptions<typeof tasks>> = {},
) {
  const f = fakeAdapter(fake);
  const ds = createDownshift({
    random: () => 1,
    adapter: f.adapter,
    tasks,
    config: staticConfig(config),
    ...extra,
  });
  const drafts: DownshiftEvents['draft'][] = [];
  ds.on('draft', (d) => drafts.push(d));
  return { ds, f, drafts };
}

const easy = { input: 'Is the blue shirt in stock?' };
const hard = mergedJson({ complexity: 5, sentiment: 'neg' }, 'Sorry to hear that, we will help.');

/** Lets background work run for a moment (for asserting that nothing happened). */
const settle = () => new Promise((r) => setTimeout(r, 20));

/** Waits until background work (draft streams) reaches a state, however slow the machine. */
async function waitFor(cond: () => boolean, timeoutMs = 3000) {
  const end = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() > end) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}
const finalDraft = (drafts: DownshiftEvents['draft'][]) => () => drafts.some((d) => d.done);

describe('merged mode: device route', () => {
  it('classifies and replies in one streamed device call', async () => {
    const { ds, f, drafts } = setup({ merged: mergedJson({}, '"Yes, in stock!"') });
    const r = await ds.run('reply', easy);
    expect(r).toMatchObject({
      mode: 'merged',
      route: 'device',
      reason: 'triage:score=0.96>=0.60',
      servedBy: 'ON_DEVICE',
      text: 'Yes, in stock!',
      checks: { passed: true },
      draft: null,
      bucket: 'reply:question:1',
    });
    expect(r.triage).toMatchObject({ valid: true, servedBy: 'ON_DEVICE' });
    expect(f.calls.map((c) => [c.side, c.kind, c.streamed])).toEqual([['device', 'merged', true]]);
    expect(drafts).toEqual([]);
    expect(r.timings.triageMs).not.toBeNull();
    expect(r.timings.answerFirstTokenMs).toBe(1);
  });

  it('prices the avoided cloud call on the reply, not the JSON wrapper', async () => {
    const reply = 'x'.repeat(400);
    const { ds } = setup(
      { merged: mergedJson({}, reply) },
      { priceInputPer1k: 1, priceOutputPer1k: 1 },
    );
    const r = await ds.run('reply', easy);
    expect(r.tokens).toMatchObject({ output: estimateTokens(reply), estimated: true });
    expect(r.costAvoidedUsd).toBeGreaterThan(0);
  });

  it('early fields say device, but a failed check on the finished reply still cascades', async () => {
    const { ds, f } = setup({ merged: mergedJson({}, 'The kurta is ₹999.') });
    const cascades: DownshiftEvents['cascade'][] = [];
    ds.on('cascade', (c) => cascades.push(c));
    const r = await ds.run('reply', { input: 'How much is the kurta?' });
    expect(r).toMatchObject({
      route: 'device->cloud',
      reason: 'cascade:required-facts',
      servedBy: 'IN_CLOUD',
      text: 'cloud answer',
      checks: { passed: false, failed: [{ check: 'required-facts' }] },
    });
    expect(r.decision!.side).toBe('device');
    expect(cascades).toEqual([
      { id: r.id, task: 'reply', failed: 'required-facts', deviceText: 'The kurta is ₹999.' },
    ]);
    expect(f.cloudCalls()).toHaveLength(1);
  });

  it('cascades with schema when the early fields were fine but the final JSON is not', async () => {
    const truncated = mergedJson().slice(0, -5);
    const { ds } = setup({ merged: truncated });
    const r = await ds.run('reply', easy);
    expect(r).toMatchObject({ route: 'device->cloud', reason: 'cascade:schema' });
    expect(r.checks!.failed[0]!.check).toBe('schema');
  });

  it('cascades when the device stream breaks after a device decision', async () => {
    const { ds } = setup({ merged: mergedJson({}, 'x'.repeat(200)), failMergedAfterChunks: 12 });
    const r = await ds.run('reply', easy);
    expect(r).toMatchObject({ route: 'device->cloud', reason: 'cascade:device-error' });
    expect(ds.deviceStatus()).toBeNull();
  });

  it('reports an SDK fallback to cloud honestly and skips verification', async () => {
    const { ds } = setup({
      merged: { text: mergedJson({}, 'The kurta is ₹999.'), servedBy: 'IN_CLOUD' },
    });
    const r = await ds.run('reply', { input: 'kurta?' });
    expect(r).toMatchObject({
      route: 'device',
      servedBy: 'IN_CLOUD',
      checks: null,
      text: 'The kurta is ₹999.',
    });
    expect(r.triage).toMatchObject({ servedBy: 'IN_CLOUD' });
    expect(ds.deviceStatus()).toBeNull();
  });
});

describe('merged mode: cloud route with early decision', () => {
  it('starts the cloud call before the device stream finishes and streams the draft', async () => {
    const { ds, f, drafts } = setup({ merged: hard, chunkSize: 4 });
    const r = await ds.run('reply', { input: 'This is unacceptable' });
    expect(r).toMatchObject({
      mode: 'merged',
      route: 'cloud',
      reason: 'triage:complexity=5',
      text: 'cloud answer',
      servedBy: 'IN_CLOUD',
    });
    const cloudStart = f.timeline.indexOf('cloud:answer:start');
    const deviceEnd = f.timeline.indexOf('device:merged:end');
    expect(cloudStart).toBeGreaterThan(-1);
    expect(deviceEnd === -1 || cloudStart < deviceEnd).toBe(true);

    await waitFor(finalDraft(drafts));
    expect(drafts.length).toBeGreaterThan(1);
    expect(drafts.every((d) => d.id === r.id)).toBe(true);
    expect(drafts.at(-1)).toMatchObject({ text: 'Sorry to hear that, we will help.', done: true });
    expect(drafts.filter((d) => d.done)).toHaveLength(1);
  });

  it('returns as soon as the cloud answers, even if Nano is still drafting', async () => {
    const { ds, f } = setup({
      merged: mergedJson({ complexity: 5 }, 'y'.repeat(400)),
      chunkSize: 2,
    });
    const r = await ds.run('reply', { input: 'hmm' });
    expect(r.route).toBe('cloud');
    expect(f.timeline).not.toContain('device:merged:end');
    await settle();
  });

  it('keeps the latest draft on the result when the draft finished first', async () => {
    const gate = deferred();
    const { ds, drafts } = setup({ merged: hard, cloudGate: gate.promise });
    const pending = ds.run('reply', { input: 'This is unacceptable' });
    await waitFor(finalDraft(drafts));
    expect(drafts.at(-1)?.done).toBe(true);
    gate.resolve();
    const r = await pending;
    expect(r.draft).toBe('Sorry to hear that, we will help.');
    expect(r.timings.firstTextMs).toBeLessThanOrEqual(r.latencyMs);
  });

  it('invalid merged output routes to cloud as low-confidence, without a draft', async () => {
    const { ds, drafts } = setup({ merged: 'I think this is easy' });
    const r = await ds.run('reply', easy);
    expect(r).toMatchObject({ route: 'cloud', reason: 'triage:invalid' });
    expect(r.triage).toMatchObject({
      valid: false,
      errors: ['not JSON'],
      raw: 'I think this is easy',
    });
    await settle();
    expect(drafts).toEqual([]);
  });

  it('a failing device call routes to cloud as invalid triage', async () => {
    const { ds } = setup({ merged: new Error('session failed') });
    const r = await ds.run('reply', easy);
    expect(r).toMatchObject({
      route: 'cloud',
      reason: 'triage:invalid',
      triage: { valid: false, errors: ['error: session failed'] },
    });
    expect(ds.deviceStatus()).toBeNull();
  });

  it("falls back to Nano's own reply from the same call when the cloud fails twice", async () => {
    const { ds, f } = setup({ merged: hard, cloud: new Error('quota') });
    const r = await ds.run('reply', easy);
    expect(r).toMatchObject({
      route: 'cloud->device',
      servedBy: 'ON_DEVICE',
      text: 'Sorry to hear that, we will help.',
      cloudFallback: { error: 'quota' },
    });
    expect(f.ofKind('merged')).toHaveLength(1); // no extra device call
    expect(f.cloudCalls()).toHaveLength(2);
  });

  it('a failing cascade is retried, then propagates (never shows the failed device answer)', async () => {
    const { ds } = setup({
      merged: mergedJson({}, 'The kurta is ₹999.'),
      cloud: new Error('down'),
    });
    await expect(ds.run('reply', { input: 'How much is the kurta?' })).rejects.toThrow('down');
  });
});

describe('merged mode: late classification', () => {
  it('decides from the full JSON when the early reader cannot parse the fields', async () => {
    // A unicode-escaped value is valid JSON but not readable by the early regex.
    const text = '{"intent":"\\u0071uestion","complexity":1,"sentiment":"neu","reply":"Yes."}';
    const { ds } = setup({ merged: text });
    const r = await ds.run('bare', easy);
    expect(r).toMatchObject({
      route: 'device',
      text: 'Yes.',
      checks: { passed: true, failed: [] },
    });
    expect(r.triage).toMatchObject({ valid: true, raw: text });
  });
});

describe('merged mode: non-streamed fallback', () => {
  it('uses run() when the adapter has no stream()', async () => {
    const { ds, f } = setup({ streaming: 'none', merged: mergedJson({}, 'Yes.') });
    const r = await ds.run('reply', easy);
    expect(r).toMatchObject({ mode: 'merged', route: 'device', text: 'Yes.' });
    expect(f.calls.map((c) => [c.kind, c.streamed])).toEqual([['merged', false]]);
    expect(r.timings.answerFirstTokenMs).toBeNull();
  });

  it('falls back to run() when opening the stream throws', async () => {
    const { ds, f } = setup({ streaming: 'throws', merged: mergedJson({}, 'Yes.') });
    const r = await ds.run('reply', easy);
    expect(r).toMatchObject({ route: 'device', text: 'Yes.' });
    expect(f.ofKind('merged')).toEqual([expect.objectContaining({ streamed: false })]);
  });

  it('still drafts and cascades without streaming', async () => {
    const hardRun = setup({ streaming: 'none', merged: hard });
    const r = await hardRun.ds.run('reply', easy);
    expect(r.route).toBe('cloud');
    await waitFor(finalDraft(hardRun.drafts));
    expect(hardRun.drafts.at(-1)).toEqual({
      id: r.id,
      task: 'reply',
      text: 'Sorry to hear that, we will help.',
      done: true,
    });
    // Without streaming, the cloud call can only start after the device call ends.
    expect(hardRun.f.timeline.indexOf('device:merged:end')).toBeLessThan(
      hardRun.f.timeline.indexOf('cloud:answer:start'),
    );

    const failing = setup({ streaming: 'none', merged: mergedJson({}, 'The kurta is ₹999.') });
    const c = await failing.ds.run('reply', { input: 'How much is the kurta?' });
    expect(c).toMatchObject({ route: 'device->cloud', reason: 'cascade:required-facts' });
  });
});

describe('mode selection and drafts on rule routes', () => {
  it('per-request mode override uses two calls', async () => {
    const { ds, f } = setup();
    const r = await ds.run('reply', { ...easy, mode: 'two-call' });
    expect(r.mode).toBe('two-call');
    expect(f.calls.map((c) => c.kind)).toEqual(['triage', 'answer']);
  });

  it('two-call mode can be the default', async () => {
    const { ds } = setup({}, {}, { mode: 'two-call' });
    expect((await ds.run('reply', easy)).mode).toBe('two-call');
  });

  it('tasks with their own schema always use two-call', async () => {
    const { ds } = setup({ device: '{"ok":true}' });
    expect(await ds.run('structured', easy)).toMatchObject({
      mode: 'two-call',
      json: { ok: true },
    });
  });

  it('two-call cloud routes also get a device draft', async () => {
    const { ds, f, drafts } = setup(
      { triage: mergedJson({ complexity: 5 }), device: 'quick draft' },
      {},
      { mode: 'two-call' },
    );
    const r = await ds.run('reply', easy);
    await waitFor(finalDraft(drafts));
    expect(r.route).toBe('cloud');
    expect(f.ofKind('answer').filter((c) => c.side === 'device')).toHaveLength(1);
    expect(drafts.at(-1)).toMatchObject({ text: 'quick draft', done: true });
  });

  it('a hard pre-route goes straight to cloud with a device-only draft in parallel', async () => {
    const { ds, f, drafts } = setup({ device: 'Draft reply' });
    const r = await ds.run('reply', { input: 'I want a refund' });
    await waitFor(finalDraft(drafts));
    expect(r).toMatchObject({
      route: 'cloud',
      reason: 'rule:keyword=refund',
      mode: null,
      triage: null,
    });
    expect(f.ofKind('merged')).toHaveLength(0);
    const draftCall = f.deviceCalls()[0]!;
    expect(draftCall.req.allowFallback).toBe(false);
    expect(draftCall.req.schema).toBeUndefined();
    expect(drafts.at(-1)).toMatchObject({ text: 'Draft reply', done: true });
  });

  it('no draft when instantDraft is off, or for rules that are not pre-routes', async () => {
    const off = setup({}, { instantDraft: false });
    await off.ds.run('reply', { input: 'refund please' });
    await settle();
    expect(off.f.deviceCalls()).toHaveLength(0);

    const kill = setup({}, { deviceKillSwitch: true });
    await kill.ds.run('reply', { input: 'refund please' });
    await settle();
    expect(kill.f.deviceCalls()).toHaveLength(0);
  });

  it('a failing draft never fails the request', async () => {
    const { ds, drafts } = setup({ device: new Error('nano crashed') });
    const r = await ds.run('reply', { input: 'refund please' });
    await waitFor(() => ds.deviceStatus() === null);
    expect(r.route).toBe('cloud');
    expect(drafts).toEqual([]);
  });
});

describe('device context, labels and token accounting', () => {
  const FULL = 'FULL SHOP FACTS '.repeat(50);

  it('sends the small device context to device calls and the full context to cloud', async () => {
    const { ds, f } = setup({ merged: mergedJson({ complexity: 5 }) });
    const r = await ds.run('retrieved', { input: 'kurta?', context: FULL });
    const merged = f.ofKind('merged')[0]!;
    const cloud = f.cloudCalls()[0]!;
    expect(merged.req.prompt).toBe('Context:\nkurta: ₹1,299\n\nMessage:\nkurta?');
    expect(cloud.req.prompt).toContain('FULL SHOP FACTS');
    expect(r.deviceInputTokens).toBe(estimateTokens(`${merged.req.system}\n${merged.req.prompt}`));
  });

  it('prices a device answer as the full-context cloud call it replaced', async () => {
    const { ds, f } = setup({}, { priceInputPer1k: 1, priceOutputPer1k: 1 });
    const r = await ds.run('retrieved', { input: 'kurta?', context: FULL });
    expect(r.route).toBe('device');
    const cloudPrompt = `Retrieves.\nContext:\n${FULL}\n\nMessage:\nkurta?`;
    expect(r.tokens.input).toBe(estimateTokens(cloudPrompt));
    expect(r.tokens.input).toBeGreaterThan(r.deviceInputTokens!);
    expect(f.ofKind('merged')).toHaveLength(1);
  });

  it('uses deviceSystem for device calls and the full system prompt for cloud', async () => {
    const f = fakeAdapter({ merged: mergedJson({ complexity: 5 }) });
    const ds = createDownshift({
      random: () => 1,
      adapter: f.adapter,
      tasks: { t: { system: 'FULL RULES', deviceSystem: 'SHORT RULES' } },
    });
    await ds.run('t', { input: 'hi' });
    expect(f.ofKind('merged')[0]!.req.system.startsWith('SHORT RULES')).toBe(true);
    expect(f.cloudCalls()[0]!.req.system).toBe('FULL RULES');
  });

  it('falls back to the full context when the retriever throws', async () => {
    const { ds, f } = setup();
    await ds.run('brokenRetriever', { input: 'hi', context: 'all facts' });
    expect(f.ofKind('merged')[0]!.req.prompt).toContain('all facts');
  });

  it('labels every call for adapter logging', async () => {
    const cascade = setup({ merged: mergedJson({}, 'The kurta is ₹999.') });
    await cascade.ds.run('reply', { input: 'How much is the kurta?' });
    expect(cascade.f.calls.map((c) => c.req.label)).toEqual(['merged', 'cascade']);

    const pre = setup();
    await pre.ds.run('reply', { input: 'refund please' });
    await waitFor(finalDraft(pre.drafts));
    expect(pre.f.calls.map((c) => c.req.label).sort()).toEqual(['answer', 'draft']);

    const two = setup({}, {}, { mode: 'two-call' });
    const r = await two.ds.run('reply', easy);
    expect(two.f.calls.map((c) => c.req.label)).toEqual(['triage', 'answer']);
    expect(r.deviceInputTokens).toBeGreaterThan(0);
  });

  it('has no device input tokens when a rule sends the request to cloud', async () => {
    const { ds } = setup({}, { deviceKillSwitch: true });
    expect((await ds.run('reply', easy)).deviceInputTokens).toBeNull();
  });
});

describe('onStart', () => {
  it('hands over the request id before any event for it', async () => {
    const { ds } = setup({ merged: hard });
    const seen: string[] = [];
    let started: number | null = null;
    ds.on('route', (e) => seen.push(`route:${e.id === started}`));
    const r = await ds.run('reply', {
      input: 'This is broken, I want help',
      onStart: (id) => {
        started = id;
        seen.push('start');
      },
    });
    expect(started).toBe(r.id);
    expect(seen[0]).toBe('start');
    expect(seen).toContain('route:true');
  });
});

describe('skipIntents', () => {
  const skipTasks = {
    reply: { system: 'You reply to customers.', skipIntents: ['spam'] },
  } satisfies Record<string, TaskDefinition>;
  const spam = { complexity: 5, sentiment: 'neg', intent: 'spam' };

  function skipSetup(fake: FakeOptions, mode?: 'two-call') {
    const f = fakeAdapter(fake);
    const ds = createDownshift({
      random: () => 1,
      adapter: f.adapter,
      tasks: skipTasks,
      config: staticConfig({}),
      intents: ['question', 'spam'],
      ...(mode ? { mode } : {}),
    });
    const routes: DownshiftEvents['route'][] = [];
    ds.on('route', (e) => routes.push(e));
    return { ds, f, routes };
  }

  it('merged: stops at the classification, with no cloud call and no reply', async () => {
    const { ds, f, routes } = skipSetup({ merged: mergedJson(spam, 'Our catalog: ...') });
    const r = await ds.run('reply', { input: 'Get 10k followers, DM for promo' });
    expect(r).toMatchObject({
      skipped: 'spam',
      text: '',
      route: 'device',
      reason: 'triage:skip=spam',
      checks: null,
      draft: null,
    });
    expect(f.calls.map((c) => c.side)).toEqual(['device']);
    expect(routes).toEqual([
      expect.objectContaining({ side: 'device', reason: 'triage:skip=spam' }),
    ]);
  });

  it('two-call: no answer call after a spam triage', async () => {
    const { ds, f } = skipSetup({ triage: triageJson(spam) }, 'two-call');
    const r = await ds.run('reply', { input: 'Get 10k followers, DM for promo' });
    expect(r).toMatchObject({ skipped: 'spam', text: '', mode: 'two-call' });
    expect(f.calls.map((c) => c.kind)).toEqual(['triage']);
  });

  it('other intents are answered as usual', async () => {
    const { ds } = skipSetup({ merged: mergedJson({}, 'Yes, in stock!') });
    const r = await ds.run('reply', easy);
    expect(r).toMatchObject({ skipped: null, text: 'Yes, in stock!' });
  });
});
