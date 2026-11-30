import { describe, expect, it } from 'vitest';
import {
  createDownshift,
  gradePassed,
  parseGrade,
  staticConfig,
  type DownshiftConfig,
  type DownshiftEvents,
  type ModelRequest,
  type TaskDefinition,
} from '../src';
import { fakeAdapter, mergedJson, type FakeOptions } from './fake-adapter';

const tasks = {
  reply: { system: 'You reply to customers.' },
  private: { system: 'Private.', privacy: 'device-only' },
} satisfies Record<string, TaskDefinition>;

const grade = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    score: 5,
    correct: true,
    complete: true,
    onPolicy: true,
    tone: true,
    issue: '',
    ...over,
  });
const failing = grade({ score: 2, correct: false, issue: 'Wrong price.' });

const isGrade = (req: ModelRequest) => req.label === 'grade';

function setup(
  opts: { grader?: string | Error; fake?: FakeOptions; config?: Partial<DownshiftConfig> } = {},
) {
  const graderReply = opts.grader ?? grade();
  const f = fakeAdapter({
    cloud: (req) => (isGrade(req) ? graderReply : 'cloud answer'),
    ...opts.fake,
  });
  const ds = createDownshift({
    adapter: f.adapter,
    tasks,
    config: staticConfig({ spotCheckRate: 1, learningMinSamples: 3, ...opts.config }),
    intents: ['question', 'complaint'],
    random: () => 0,
  });
  const checks: DownshiftEvents['spotcheck'][] = [];
  ds.on('spotcheck', (e) => checks.push(e));
  const next = () =>
    new Promise<DownshiftEvents['spotcheck']>((r) => {
      const off = ds.on('spotcheck', (e) => {
        off();
        r(e);
      });
    });
  return { ds, f, checks, next };
}

const easy = { input: 'Is the blue shirt in stock?', context: 'blue shirt: in stock' };

describe('grades', () => {
  it('parses and judges a grade', () => {
    expect(parseGrade(grade())).toMatchObject({ score: 5, issue: '' });
    expect(parseGrade('not json')).toBeNull();
    expect(parseGrade(JSON.stringify({ score: 9 }))).toBeNull();
    expect(gradePassed(parseGrade(grade())!)).toBe(true);
    expect(gradePassed(parseGrade(grade({ score: 4, tone: false }))!)).toBe(true);
    expect(gradePassed(parseGrade(grade({ score: 5, correct: false }))!)).toBe(false);
    expect(gradePassed(parseGrade(failing)!)).toBe(false);
  });
});

describe('spot-check sampling', () => {
  it('grades a sampled device answer in the background and learns from it', async () => {
    const { ds, f, next } = setup();
    const graded = next();
    const r = await ds.run('reply', easy);
    expect(r).toMatchObject({ route: 'device', spotCheck: 'queued', bucket: 'reply:question:1' });
    const e = await graded;
    expect(e).toMatchObject({
      id: r.id,
      bucket: 'reply:question:1',
      passed: true,
      manual: false,
      error: null,
      typeStats: { n: 1, passes: 1 },
    });
    const gradeCall = f.calls.find((c) => isGrade(c.req))!;
    expect(gradeCall.side).toBe('cloud');
    // The grader sees the full context and the answer it grades.
    expect(gradeCall.req.prompt).toContain('blue shirt: in stock');
    expect(gradeCall.req.prompt).toContain('device answer');
    const stats = await ds.stats();
    expect(stats['reply:question:1']).toMatchObject({ n: 1, passes: 1 });
    expect(stats['reply:question']).toMatchObject({ n: 1, passes: 1 });
  });

  it('respects the rate', async () => {
    const { ds, f } = setup({ config: { spotCheckRate: 0 } });
    const r = await ds.run('reply', easy);
    expect(r.spotCheck).toBeNull();
    await new Promise((res) => setTimeout(res, 10));
    expect(f.calls.some((c) => isGrade(c.req))).toBe(false);
  });

  it('never samples cloud answers, cascades or private tasks', async () => {
    const hard = setup({
      fake: { merged: mergedJson({ complexity: 5, sentiment: 'neg' }, 'Sorry.') },
    });
    expect((await hard.ds.run('reply', easy)).spotCheck).toBeNull();
    const priv = setup();
    expect((await priv.ds.run('private', easy)).spotCheck).toBeNull();
  });
});

describe('learning from grades', () => {
  it('raises the threshold of a question type that keeps failing', async () => {
    const { ds } = setup({ grader: failing });
    const outcomes = [];
    for (let i = 0; i < 3; i++) {
      outcomes.push(
        await ds.spotCheck({ task: 'reply', input: 'q', text: 'a', bucket: 'reply:question:1' }),
      );
    }
    expect(outcomes.map((o) => o.passed)).toEqual([false, false, false]);
    expect(outcomes[0]!.threshold).toEqual({ before: 0.6, after: 0.6 });
    // The third grade reaches learningMinSamples (3): the threshold rises.
    expect(outcomes[2]!.threshold!.after).toBeGreaterThan(0.6);
    expect(outcomes[2]!.typeStats).toMatchObject({ n: 3, passes: 0 });
  });

  it('a new bucket learns from its question type until it has its own grades', async () => {
    const { ds } = setup({ grader: failing, config: { spotCheckRate: 0 } });
    for (let i = 0; i < 3; i++) {
      await ds.spotCheck({ task: 'reply', input: 'q', text: 'a', bucket: 'reply:question:1' });
    }
    // complexity 2 has no grades of its own, so it uses reply:question's.
    const r = await ds.run('reply', {
      input: 'Which colour suits me?',
      mode: 'two-call',
    });
    expect(r.decision).toMatchObject({
      bucket: 'reply:question:1',
      statsBucket: 'reply:question:1',
    });
    const fresh = setup({
      grader: failing,
      config: { spotCheckRate: 0 },
      fake: { triage: JSON.stringify({ intent: 'question', complexity: 2, sentiment: 'neu' }) },
    });
    for (let i = 0; i < 3; i++) {
      await fresh.ds.spotCheck({
        task: 'reply',
        input: 'q',
        text: 'a',
        bucket: 'reply:question:1',
      });
    }
    const r2 = await fresh.ds.run('reply', { input: 'Which colour suits me?', mode: 'two-call' });
    expect(r2.decision).toMatchObject({
      bucket: 'reply:question:2',
      statsBucket: 'reply:question',
    });
    expect(r2.decision!.learnedAdjustment).toBeGreaterThan(0);
  });
});

describe('ds.spotCheck', () => {
  it('reports grader failures without touching stats', async () => {
    const { ds } = setup({ grader: new Error('quota') });
    const o = await ds.spotCheck({ task: 'reply', input: 'q', text: 'a', bucket: 'reply:x:1' });
    expect(o).toMatchObject({ passed: null, grade: null, manual: true });
    expect(o.error).toContain('quota');
    expect(await ds.stats()).toEqual({});
  });

  it('rejects invalid grades and private tasks', async () => {
    const bad = setup({ grader: 'looks fine to me' });
    expect(
      (await bad.ds.spotCheck({ task: 'reply', input: 'q', text: 'a', bucket: null })).error,
    ).toContain('invalid grade');
    const { ds, f } = setup();
    const o = await ds.spotCheck({ task: 'private', input: 'q', text: 'a', bucket: 'private:x:1' });
    expect(o.error).toMatch(/never sent/);
    expect(f.calls).toEqual([]);
  });

  it('grades without learning when there is no bucket', async () => {
    const { ds } = setup();
    const o = await ds.spotCheck({ task: 'reply', input: 'q', text: 'a', bucket: null });
    expect(o).toMatchObject({ passed: true, typeStats: null, threshold: null });
    expect(await ds.stats()).toEqual({});
  });
});
