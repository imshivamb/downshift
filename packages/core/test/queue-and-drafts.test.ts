import { describe, expect, it } from 'vitest';
import {
  createDownshift,
  dropUnsupportedStatusClaims,
  staticConfig,
  type DownshiftEvents,
  type ModelAdapter,
  type ModelRequest,
  type TaskDefinition,
} from '../src';
import { deferred, fakeAdapter, mergedJson } from './fake-adapter';

const tasks = {
  reply: { system: 'Reply.' },
  numbered: { system: 'Reply.', format: (t: string) => t.replace(/ (\d)\. /g, '\n$1. ') },
} satisfies Record<string, TaskDefinition>;

async function waitFor(cond: () => boolean, timeoutMs = 3000) {
  const end = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() > end) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe('warmUp', () => {
  it('runs one tiny strict device call and reports the time', async () => {
    const f = fakeAdapter({ device: 'OK' });
    const ds = createDownshift({ random: () => 1, adapter: f.adapter, tasks });
    const r = await ds.warmUp();
    expect(r.ok).toBe(true);
    expect(f.calls).toEqual([
      expect.objectContaining({
        side: 'device',
        req: expect.objectContaining({ label: 'warmup', allowFallback: false }),
      }),
    ]);
  });

  it('does nothing when the device is unavailable', async () => {
    const f = fakeAdapter({ deviceAvailable: false });
    const ds = createDownshift({ random: () => 1, adapter: f.adapter, tasks });
    expect(await ds.warmUp()).toEqual({ ok: false, ms: 0, reason: 'device unavailable' });
    expect(f.calls).toHaveLength(0);
  });

  it('never throws, and invalidates the device on failure', async () => {
    const f = fakeAdapter({ device: new Error('load failed'), streaming: 'none' });
    const ds = createDownshift({ random: () => 1, adapter: f.adapter, tasks });
    const r = await ds.warmUp();
    expect(r).toMatchObject({ ok: false, reason: 'load failed' });
    expect(ds.deviceStatus()).toBeNull();
  });
});

describe('device queue', () => {
  it('never runs two device calls at once', async () => {
    let active = 0;
    let maxActive = 0;
    const gate = deferred();
    const adapter: ModelAdapter = {
      checkDevice: async () => true,
      async run(side, req: ModelRequest) {
        if (side === 'device') {
          active++;
          maxActive = Math.max(maxActive, active);
          await gate.promise;
          active--;
          return {
            text: req.label === 'merged' ? mergedJson() : 'x',
            servedBy: 'ON_DEVICE',
            latencyMs: 1,
          };
        }
        return { text: 'cloud', servedBy: 'IN_CLOUD', latencyMs: 1 };
      },
    };
    const ds = createDownshift({ random: () => 1, adapter, tasks });
    const runs = [ds.warmUp(), ds.run('reply', { input: 'a' }), ds.run('reply', { input: 'b' })];
    await new Promise((r) => setTimeout(r, 10));
    expect(ds.deviceBusy()).toBe(true);
    gate.resolve();
    const [, a, b] = await Promise.all(runs);
    expect(maxActive).toBe(1);
    expect(ds.deviceBusy()).toBe(false);
    expect(
      (b as { timings: { deviceQueueMs: number } }).timings.deviceQueueMs,
    ).toBeGreaterThanOrEqual(0);
    expect(a).toMatchObject({ route: 'device' });
  });

  it('skips a draft when the device is busy, with a note', async () => {
    const gate = deferred();
    const f = fakeAdapter({ device: 'draft text' });
    const slow: ModelAdapter = {
      ...f.adapter,
      stream: undefined,
      async run(side, req) {
        if (req.label === 'warmup') await gate.promise;
        return f.adapter.run(side, req);
      },
    };
    const ds = createDownshift({ random: () => 1, adapter: slow, tasks, config: staticConfig() });
    const warm = ds.warmUp();
    await new Promise((r) => setTimeout(r, 5));
    const r = await ds.run('reply', { input: 'I want a refund' });
    expect(r.route).toBe('cloud');
    expect(r.draft).toBeNull();
    expect(r.notes).toContain('draft skipped: on-device model busy');
    gate.resolve();
    await warm;
  });
});

describe('drafts', () => {
  it('drop invented order-status sentences and say so in notes', async () => {
    const gate = deferred();
    const f = fakeAdapter({
      device: 'Thanks for writing. Your Anarkali in size S was dispatched yesterday. We will help.',
      cloudGate: gate.promise,
    });
    const ds = createDownshift({ random: () => 1, adapter: f.adapter, tasks });
    const drafts: DownshiftEvents['draft'][] = [];
    ds.on('draft', (d) => drafts.push(d));
    const pending = ds.run('reply', { input: 'I want a refund for order 12' });
    await waitFor(() => drafts.some((d) => d.done));
    gate.resolve();
    const r = await pending;
    expect(r.draft).toBe('Thanks for writing. We will help.');
    expect(r.notes).toContain(
      'draft sentences dropped: Your Anarkali in size S was dispatched yesterday.',
    );
    const draftCall = f.calls.find((c) => c.req.label === 'draft')!;
    expect(draftCall.req.system).toContain('Never state an order status');
  });

  it('use a finished draft as the explicit fallback answer when the cloud fails', async () => {
    const gate = deferred();
    const f = fakeAdapter({
      device: 'We are on it.',
      cloud: new Error('down'),
      cloudGate: gate.promise,
    });
    const ds = createDownshift({ random: () => 1, adapter: f.adapter, tasks });
    const drafts: DownshiftEvents['draft'][] = [];
    ds.on('draft', (d) => drafts.push(d));
    const pending = ds.run('reply', { input: 'refund please' });
    await waitFor(() => drafts.some((d) => d.done));
    gate.resolve();
    const r = await pending;
    expect(r).toMatchObject({ route: 'cloud->device', text: 'We are on it.' });
    expect(f.calls.filter((c) => c.side === 'device')).toHaveLength(1); // no second device call
  });

  it('record a failed draft in notes', async () => {
    const f = fakeAdapter({ device: new Error('nano crashed'), streaming: 'none' });
    const ds = createDownshift({ random: () => 1, adapter: f.adapter, tasks });
    const r = await ds.run('reply', { input: 'refund please' });
    await waitFor(() => ds.deviceStatus() === null);
    expect(r.route).toBe('cloud');
    await waitFor(() => r.notes.some((n) => n.startsWith('draft failed')));
  });
});

describe('format hook', () => {
  it('formats device answers before checks and display', async () => {
    const f = fakeAdapter({ merged: mergedJson({}, 'Answers: 1. Yes. 2. No.') });
    const ds = createDownshift({ random: () => 1, adapter: f.adapter, tasks });
    expect((await ds.run('numbered', { input: 'q' })).text).toBe('Answers:\n1. Yes.\n2. No.');
  });
});

describe('dropUnsupportedStatusClaims', () => {
  it('keeps status phrases the customer or facts mention', () => {
    const text = 'Tracking says delivered. It was shipped on Monday. Thanks!';
    expect(dropUnsupportedStatusClaims(text, ['tracking said delivered', ''])).toEqual({
      text: 'Tracking says delivered. Thanks!',
      dropped: ['It was shipped on Monday.'],
    });
    expect(dropUnsupportedStatusClaims('All good', [])).toEqual({ text: 'All good', dropped: [] });
  });
});

describe('DeviceQueue priority', () => {
  it('runs waiting answers before waiting drafts, FIFO within a priority', async () => {
    const { DeviceQueue, PRIORITY } = await import('../src/downshift');
    const q = new DeviceQueue();
    const order: string[] = [];
    const gate = deferred();
    const first = q.run(async () => {
      await gate.promise;
      order.push('running');
    });
    const jobs = [
      q.run(async () => void order.push('draft-1'), PRIORITY.draft),
      q.run(async () => void order.push('answer-1'), PRIORITY.answer),
      q.run(async () => void order.push('warmup'), PRIORITY.warmup),
      q.run(async () => void order.push('answer-2'), PRIORITY.answer),
    ];
    expect(q.busy).toBe(true);
    gate.resolve();
    await Promise.all([first, ...jobs]);
    expect(order).toEqual(['running', 'answer-1', 'answer-2', 'warmup', 'draft-1']);
    expect(q.busy).toBe(false);
  });

  it('keeps going after a failed job', async () => {
    const { DeviceQueue } = await import('../src/downshift');
    const q = new DeviceQueue();
    await expect(q.run(async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    expect(await q.run(async () => 'ok')).toBe('ok');
  });
});

describe('drafts are capped for display', () => {
  it('cuts long drafts at a sentence boundary', async () => {
    const { capDraft } = await import('../src');
    const long = `${'A short sentence. '.repeat(30)}`;
    const capped = capDraft(long);
    expect(capped.length).toBeLessThanOrEqual(320);
    expect(capped.endsWith('.')).toBe(true);
    expect(capDraft('x'.repeat(400))).toMatch(/…$/);
    expect(capDraft('short')).toBe('short');
  });
});

describe('grounding and meta checks', () => {
  it('groundedNumbers accepts numbers from facts or the message, rejects invented ones', async () => {
    const { groundedNumbers } = await import('../src');
    const c = groundedNumbers();
    const base = {
      input: 'Order #4821, 36 bust',
      task: 't',
      facts: 'Price ₹1,299. Delivery 3-5 days.',
    };
    expect(c.run({ ...base, text: 'It is ₹1,299 and arrives in 3-5 days (order 4821).' })).toEqual({
      ok: true,
    });
    expect(c.run({ ...base, text: '1. Yes\n2. For a 36 bust take M.' })).toEqual({ ok: true });
    expect(c.run({ ...base, text: '1. Yes, it is. 2. For a 36 bust take M.' })).toEqual({
      ok: true,
    });
    expect(c.run({ ...base, text: 'Pick 2 colours.' })).toMatchObject({ ok: false });
    expect(c.run({ ...base, text: 'We have 3 sizes in stock at ₹999.' })).toEqual({
      ok: false,
      detail: 'not in facts or message: 999',
    });
    expect(c.run({ ...base, facts: undefined, text: 'Only 2 left.' })).toMatchObject({ ok: false });
  });

  it('noMetaLeak catches echoed instructions', async () => {
    const { noMetaLeak } = await import('../src');
    const c = noMetaLeak();
    const run = (text: string) => c.run({ text, input: '', task: 't' });
    expect(run('The team will check only for what the facts don’t cover.')).toMatchObject({
      ok: false,
    });
    expect(run('The team will check for any details not covered here.')).toMatchObject({
      ok: false,
    });
    expect(run('Delivery takes 3-5 days. Team Studio Meera')).toEqual({ ok: true });
  });
});
