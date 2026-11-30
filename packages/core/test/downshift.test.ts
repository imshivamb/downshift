import { describe, expect, it, vi } from 'vitest';
import {
  createDownshift,
  DownshiftError,
  MemoryStatsStore,
  requiredFacts,
  staticConfig,
  type CreateDownshiftOptions,
  type DownshiftConfig,
  type DownshiftEvents,
  type TaskDefinition,
} from '../src';
import { fakeAdapter, triageJson, type FakeOptions } from './fake-adapter';

const tasks = {
  reply: {
    system: 'You reply to customers.',
    checks: [requiredFacts(({ input }) => (input.includes('kurta') ? ['₹1,299'] : []))],
  },
  private: { system: 'Private reply.', privacy: 'device-only', checks: [requiredFacts(['never'])] },
  pinnedCloud: { system: 'Pinned.', route: 'cloud' },
  pinnedDevice: { system: 'Pinned.', route: 'device' },
  structured: {
    system: 'Extract.',
    schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
  },
  renamed: { name: 'custom-name', system: 'x' },
} satisfies Record<string, TaskDefinition>;

function setup(
  fake: FakeOptions = {},
  config: Partial<DownshiftConfig> = {},
  extra: Partial<CreateDownshiftOptions<typeof tasks>> = {},
) {
  const f = fakeAdapter(fake);
  // This suite covers the two-call path; merged mode has its own suite.
  const ds = createDownshift({
    random: () => 1,
    adapter: f.adapter,
    tasks,
    config: staticConfig(config),
    mode: 'two-call',
    ...extra,
  });
  return { ds, f };
}

const easy = { input: 'Is the blue shirt in stock?' };
const hardTriage = triageJson({ complexity: 5, sentiment: 'neg' });

describe('createDownshift: happy paths', () => {
  it('routes an easy message to the device after triage', async () => {
    const { ds, f } = setup();
    const r = await ds.run('reply', easy);
    expect(r).toMatchObject({
      task: 'reply',
      text: 'device answer',
      route: 'device',
      reason: 'triage:score=0.96>=0.60',
      servedBy: 'ON_DEVICE',
      bucket: 'reply:question:1',
      checks: { passed: true, failed: [] },
    });
    expect(r.triage).toMatchObject({ valid: true, servedBy: 'ON_DEVICE' });
    expect(r.timings.triageMs).not.toBeNull();
    expect(r.timings.cascadeMs).toBeNull();
    expect(r.mode).toBe('two-call');
    expect(f.calls.map((c) => [c.side, c.kind])).toEqual([
      ['device', 'triage'],
      ['device', 'answer'],
    ]);
    expect(f.cloudCalls()).toHaveLength(0);
  });

  it('routes a hard message to the cloud; cloud answers get advisory checks only', async () => {
    const { ds, f } = setup({ triage: hardTriage });
    const r = await ds.run('reply', { input: 'kurta, size chart please' });
    expect(r).toMatchObject({
      route: 'cloud',
      reason: 'triage:complexity=5',
      servedBy: 'IN_CLOUD',
      text: 'cloud answer',
      // The cloud answer misses the kurta price: reported, but nothing is escalated.
      checks: { passed: false, advisory: true, failed: [{ check: 'required-facts' }] },
    });
    expect(f.cloudCalls()).toHaveLength(1);
  });

  it('sends context and input in one single-turn prompt with the task system prompt', async () => {
    const { ds, f } = setup();
    await ds.run('reply', { input: 'hi', context: { shop: 'Meera' } });
    const answer = f.calls.find((c) => c.kind === 'answer')!;
    expect(answer.req.system).toBe('You reply to customers.');
    expect(answer.req.prompt).toBe('Context:\n{\n  "shop": "Meera"\n}\n\nMessage:\nhi');
    // Downshift owns every fallback: the adapter must never fall back on its own.
    expect(answer.req.allowFallback).toBe(false);
    expect(answer.req.schema).toBeUndefined();
  });

  it('cleans wrapping quotes from free-text answers', async () => {
    const { ds } = setup({ device: '  "Yes, in stock!"  ' });
    expect((await ds.run('reply', easy)).text).toBe('Yes, in stock!');
  });

  it('uses the task name override', async () => {
    const { ds } = setup();
    expect((await ds.run('renamed', easy)).bucket).toBe('custom-name:question:1');
  });

  it('works with only an adapter and tasks (default config, stats, clock, online)', async () => {
    const f = fakeAdapter();
    const ds = createDownshift({ random: () => 1, adapter: f.adapter, tasks });
    const r = await ds.run('reply', easy);
    expect(r).toMatchObject({ route: 'device', costAvoidedUsd: null });
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('throws on an unknown task', async () => {
    const { ds } = setup();
    // @ts-expect-error unknown task name
    await expect(ds.run('nope', easy)).rejects.toMatchObject({ code: 'unknown-task' });
  });
});

describe('rules through ds.run', () => {
  it('kill switch goes to cloud with no triage call', async () => {
    const { ds, f } = setup({}, { deviceKillSwitch: true });
    const r = await ds.run('reply', easy);
    expect(r).toMatchObject({
      route: 'cloud',
      reason: 'rule:kill-switch',
      triage: null,
      decision: null,
    });
    expect(f.deviceCalls()).toHaveLength(0);
    expect(r.timings.triageMs).toBeNull();
  });

  it('device unavailable goes to cloud', async () => {
    const { ds, f } = setup({ deviceAvailable: false });
    expect(await ds.run('reply', easy)).toMatchObject({
      route: 'cloud',
      reason: 'rule:device-unavailable',
    });
    expect(f.deviceCalls()).toHaveLength(0);
  });

  it('a failing availability check counts as unavailable', async () => {
    const { ds } = setup({ deviceAvailable: new Error('no api') });
    expect((await ds.run('reply', easy)).reason).toBe('rule:device-unavailable');
    expect(ds.deviceStatus()).toBe(false);
  });

  it('pinned routes skip triage', async () => {
    const { ds, f } = setup();
    expect(await ds.run('pinnedCloud', easy)).toMatchObject({
      route: 'cloud',
      reason: 'rule:pinned=cloud',
    });
    expect(await ds.run('pinnedDevice', easy)).toMatchObject({
      route: 'device',
      reason: 'rule:pinned=device',
    });
    expect(f.calls.filter((c) => c.kind === 'triage')).toHaveLength(0);
  });

  it('over the token budget goes to cloud', async () => {
    const { ds } = setup({}, { maxDeviceInputTokens: 10 });
    const r = await ds.run('reply', { input: 'x'.repeat(200) });
    expect(r.route).toBe('cloud');
    expect(r.reason).toMatch(/^rule:tokens=\d+>10$/);
  });

  it('unsupported language goes to cloud', async () => {
    const { ds } = setup({}, {}, { languageDetector: { detect: async () => 'hi' } });
    expect(await ds.run('reply', easy)).toMatchObject({
      route: 'cloud',
      reason: 'rule:language=hi',
    });
  });

  it('respects deviceLanguages', async () => {
    const { ds } = setup(
      {},
      {},
      { languageDetector: { detect: async () => 'es' }, deviceLanguages: ['en', 'es'] },
    );
    expect((await ds.run('reply', easy)).route).toBe('device');
  });
});

describe('triage failures', () => {
  it('invalid JSON is a low-confidence signal: routes to cloud, no crash', async () => {
    const { ds } = setup({ triage: 'this one looks easy' });
    const r = await ds.run('reply', easy);
    expect(r).toMatchObject({
      route: 'cloud',
      reason: 'triage:invalid',
      bucket: 'reply:unknown:0',
      triage: { valid: false, errors: ['not JSON'], raw: 'this one looks easy' },
    });
  });

  it('schema-invalid JSON is also treated as invalid', async () => {
    const { ds } = setup({ triage: triageJson({ complexity: 11 }) });
    const r = await ds.run('reply', easy);
    expect(r.triage).toMatchObject({ valid: false });
    expect(r.reason).toBe('triage:invalid');
  });

  it('a throwing triage call routes to cloud and invalidates the device cache', async () => {
    const { ds, f } = setup({ triage: new Error('session failed') });
    const r = await ds.run('reply', easy);
    expect(r).toMatchObject({
      route: 'cloud',
      triage: { valid: false, errors: ['error: session failed'], raw: null, servedBy: null },
    });
    expect(ds.deviceStatus()).toBeNull();
    await ds.run('reply', easy);
    expect(f.checkDeviceCalls).toBe(2);
  });

  it('reports non-Error throws from triage', async () => {
    const { ds } = setup({
      triage: () => {
        throw 'raw string';
      },
    });
    expect((await ds.run('reply', easy)).triage).toMatchObject({ errors: ['error: raw string'] });
  });

  it('a triage that the SDK served in the cloud invalidates the device cache', async () => {
    const { ds } = setup({ triage: { text: triageJson(), servedBy: 'IN_CLOUD' } });
    const r = await ds.run('reply', easy);
    expect(r.triage).toMatchObject({ valid: true, servedBy: 'IN_CLOUD' });
    expect(ds.deviceStatus()).toBeNull();
  });
});

describe('thresholds and buckets through ds.run', () => {
  it('a per-bucket override changes the route for that bucket', async () => {
    const { ds } = setup({}, { thresholdOverrides: { 'reply:question:1': 0.97 } });
    const r = await ds.run('reply', easy);
    expect(r.route).toBe('cloud');
    expect(r.decision).toMatchObject({ thresholdSource: 'override', threshold: 0.97 });
  });

  it('reads learned bucket stats from the StatsStore', async () => {
    const stats = new MemoryStatsStore();
    await stats.put('reply:question:1', { n: 20, passes: 2, updatedAt: 0 });
    const { ds } = setup({}, {}, { stats });
    const r = await ds.run('reply', easy);
    expect(r.decision!.learnedAdjustment).toBeCloseTo(0.35);
    expect(r.route).toBe('cloud');
    expect(await ds.stats()).toHaveProperty('reply:question:1');
  });
});

describe('verify and cascade', () => {
  it('a failed check reruns on cloud and reports device->cloud', async () => {
    const { ds, f } = setup({ device: 'The kurta is ₹999.' });
    const events: DownshiftEvents['cascade'][] = [];
    ds.on('cascade', (e) => events.push(e));
    const r = await ds.run('reply', { input: 'How much is the kurta?' });
    expect(r).toMatchObject({
      route: 'device->cloud',
      reason: 'cascade:required-facts',
      servedBy: 'IN_CLOUD',
      text: 'cloud answer',
      checks: { passed: false, failed: [{ check: 'required-facts', detail: 'missing: ₹1,299' }] },
    });
    expect(r.timings.cascadeMs).not.toBeNull();
    expect(events).toEqual([
      { id: r.id, task: 'reply', failed: 'required-facts', deviceText: 'The kurta is ₹999.' },
    ]);
    expect(f.cloudCalls()).toHaveLength(1);
  });

  it('a device error cascades to cloud', async () => {
    const { ds } = setup({ device: new Error('OOM') });
    const r = await ds.run('pinnedDevice', easy);
    expect(r).toMatchObject({ route: 'device->cloud', reason: 'cascade:device-error' });
    expect(ds.deviceStatus()).toBeNull();
  });

  it('with the kill switch on, a failing cloud is retried once and then propagates', async () => {
    const { ds, f } = setup({ cloud: new Error('quota') }, { deviceKillSwitch: true });
    await expect(ds.run('reply', easy)).rejects.toThrow('quota');
    expect(f.cloudCalls()).toHaveLength(2);
    expect(f.deviceCalls()).toHaveLength(0);
  });

  it('a failing cloud is retried once, then answered on-device explicitly', async () => {
    const { ds, f } = setup({ cloud: new Error('503'), device: 'Device answer here.' });
    const r = await ds.run('pinnedCloud', easy);
    expect(r).toMatchObject({
      route: 'cloud->device',
      servedBy: 'ON_DEVICE',
      text: 'Device answer here.',
      cloudFallback: { error: '503' },
    });
    expect(f.cloudCalls()).toHaveLength(2);
    expect(r.notes).toEqual(['cloud retry after: 503', 'cloud failed, answered on-device: 503']);
    expect(f.cloudCalls().every((c) => c.req.allowFallback === false)).toBe(true);
  });

  it('a retry that succeeds is a normal cloud answer, with a note', async () => {
    let n = 0;
    const { ds } = setup({ cloud: () => (n++ === 0 ? new Error('blip') : 'second try') });
    const r = await ds.run('pinnedCloud', easy);
    expect(r).toMatchObject({ route: 'cloud', text: 'second try', cloudFallback: null });
    expect(r.notes).toEqual(['cloud retry after: blip']);
  });

  it('a cloud response the adapter served on-device is not a cloud success', async () => {
    const { ds } = setup({ cloud: { text: 'sneaky', servedBy: 'ON_DEVICE' }, device: 'Explicit.' });
    const r = await ds.run('pinnedCloud', easy);
    expect(r.route).toBe('cloud->device');
    expect(r.cloudFallback!.error).toBe('cloud call was served on-device');
  });

  it('no device fallback when the device is unavailable: the cloud error propagates', async () => {
    const { ds } = setup({ cloud: new Error('down'), deviceAvailable: false });
    await expect(ds.run('reply', easy)).rejects.toThrow('down');
  });

  it('schema tasks validate JSON and expose it', async () => {
    const ok = setup({ device: '{"ok":true}' });
    const r = await ok.ds.run('structured', easy);
    expect(r).toMatchObject({ route: 'device', json: { ok: true } });
    expect(ok.f.calls.find((c) => c.kind === 'answer')!.req.schema).toBeDefined();

    const bad = setup({ device: '{"nope":1}', cloud: '{"ok":false}' });
    expect(await bad.ds.run('structured', easy)).toMatchObject({
      route: 'device->cloud',
      reason: 'cascade:schema',
      json: { ok: false },
    });

    const unparsable = setup({ device: '{"nope":1}', cloud: 'not json' });
    const u = await unparsable.ds.run('structured', easy);
    expect(u.json).toBeUndefined();
  });

  it('does not verify when the SDK fell back to cloud on a device route', async () => {
    const { ds } = setup({ device: { text: 'The kurta is ₹999.', servedBy: 'IN_CLOUD' } });
    const r = await ds.run('reply', { input: 'kurta?' });
    expect(r).toMatchObject({ route: 'device', servedBy: 'IN_CLOUD', checks: null });
    expect(ds.deviceStatus()).toBeNull();
  });
});

describe('privacy device-only', () => {
  it('never calls the cloud, even with kill switch and failing checks', async () => {
    const { ds, f } = setup({ device: 'fails the check' }, { deviceKillSwitch: true });
    const r = await ds.run('private', easy);
    expect(r).toMatchObject({
      route: 'device',
      reason: 'rule:privacy=device-only',
      servedBy: 'ON_DEVICE',
      checks: { passed: false },
    });
    expect(f.cloudCalls()).toHaveLength(0);
    expect(f.calls.every((c) => c.req.allowFallback === false)).toBe(true);
  });

  it('throws instead of using the cloud when the device is unavailable', async () => {
    const { ds, f } = setup({ deviceAvailable: false });
    await expect(ds.run('private', easy)).rejects.toMatchObject({ code: 'device-unavailable' });
    expect(f.calls).toHaveLength(0);
  });

  it('rethrows device errors instead of cascading', async () => {
    const { ds, f } = setup({ device: new Error('crash') });
    await expect(ds.run('private', easy)).rejects.toThrow('crash');
    expect(f.cloudCalls()).toHaveLength(0);
  });

  it('flags an adapter that leaked a device-only request to the cloud', async () => {
    const { ds } = setup({ device: { text: 'x', servedBy: 'IN_CLOUD' } });
    const err = await ds.run('private', easy).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DownshiftError);
    expect(err).toMatchObject({ code: 'privacy-violation' });
  });
});

describe('offline', () => {
  it('routes to device and does not cascade on failed checks', async () => {
    const { ds, f } = setup({ device: 'The kurta is ₹999.' }, {}, { isOnline: () => false });
    const r = await ds.run('reply', { input: 'kurta price?' });
    expect(r).toMatchObject({ route: 'device', reason: 'rule:offline', checks: { passed: false } });
    expect(f.cloudCalls()).toHaveLength(0);
  });

  it('rethrows device errors when offline', async () => {
    const { ds } = setup({ device: new Error('gone') }, {}, { isOnline: () => false });
    await expect(ds.run('reply', easy)).rejects.toThrow('gone');
  });
});

describe('device availability cache', () => {
  it('checks once across many requests', async () => {
    const { ds, f } = setup();
    expect(ds.deviceStatus()).toBeNull();
    await Promise.all([ds.run('reply', easy), ds.run('reply', easy), ds.run('reply', easy)]);
    expect(f.checkDeviceCalls).toBe(1);
    expect(ds.deviceStatus()).toBe(true);
  });

  it('refreshDevice re-checks', async () => {
    const { ds, f } = setup();
    await ds.run('reply', easy);
    f.setDeviceAvailable(false);
    expect(await ds.refreshDevice()).toBe(false);
    expect(f.checkDeviceCalls).toBe(2);
    expect((await ds.run('reply', easy)).reason).toBe('rule:device-unavailable');
  });
});

describe('cost and tokens', () => {
  it('costAvoided is null when prices are 0', async () => {
    const { ds } = setup();
    const r = await ds.run('reply', easy);
    expect(r.costAvoidedUsd).toBeNull();
    expect(r.tokens.estimated).toBe(true);
  });

  it('estimates avoided cost for device answers from estimated tokens', async () => {
    const { ds } = setup({ device: 'x'.repeat(400) }, { priceInputPer1k: 1, priceOutputPer1k: 2 });
    const r = await ds.run('reply', easy);
    expect(r.tokens).toMatchObject({ output: 100, estimated: true });
    expect(r.costAvoidedUsd).toBeCloseTo((r.tokens.input / 1000) * 1 + (100 / 1000) * 2);
  });

  it('uses reported tokens and avoids $0 for cloud answers', async () => {
    const { ds } = setup(
      { cloud: { text: 'ok', inputTokens: 120, outputTokens: 30 } },
      { priceInputPer1k: 1, priceOutputPer1k: 2, deviceKillSwitch: true },
    );
    const r = await ds.run('reply', easy);
    expect(r.tokens).toEqual({ input: 120, output: 30, estimated: false });
    expect(r.costAvoidedUsd).toBe(0);
  });
});

describe('events', () => {
  it('emits route then result; off() stops delivery', async () => {
    const { ds } = setup();
    const seen: string[] = [];
    const onRoute = vi.fn((e: DownshiftEvents['route']) =>
      seen.push(`route:${e.side}:${e.reason}`),
    );
    ds.on('route', onRoute);
    const unsub = ds.on('result', (r) => seen.push(`result:${r.route}`));
    await ds.run('reply', easy);
    expect(seen).toEqual(['route:device:triage:score=0.96>=0.60', 'result:device']);
    ds.off('route', onRoute);
    unsub();
    await ds.run('reply', easy);
    expect(seen).toHaveLength(2);
  });

  it('measures timings with the injected clock', async () => {
    let t = 0;
    const { ds } = setup({}, {}, { now: () => (t += 10) });
    const r = await ds.run('reply', easy);
    expect(r.timings.rulesMs).toBe(10);
    expect(r.timings.triageMs).toBeGreaterThan(0);
    expect(r.timings.executeMs).toBeGreaterThan(0);
    expect(r.timings.deviceQueueMs).toBeGreaterThan(0);
    expect(r.timings.firstTextMs).toBeGreaterThan(0);
    expect(r.timings.answerFirstTokenMs).toBe(1); // device answers stream through the queue
    expect(r.latencyMs).toBeGreaterThan(0);
  });
});
