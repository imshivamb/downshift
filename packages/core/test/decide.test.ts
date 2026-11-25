import { describe, expect, it } from 'vitest';
import {
  baseThreshold,
  bucketKey,
  decide,
  decisionReason,
  DEFAULT_CONFIG,
  DEFAULT_WEIGHTS,
  learnedAdjustment,
  passRate,
  type DownshiftConfig,
  type TriageSignals,
} from '../src';

const sig = (over: Partial<TriageSignals> = {}): TriageSignals => ({
  intent: 'question',
  complexity: 1,
  sentiment: 'neutral',
  ...over,
});
const cfg = (over: Partial<DownshiftConfig> = {}): DownshiftConfig => ({
  ...DEFAULT_CONFIG,
  ...over,
});

describe('bucketKey', () => {
  it('is task:intent:complexity, or task:unknown:0 without triage', () => {
    expect(bucketKey('reply', sig({ complexity: 3 }))).toBe('reply:question:3');
    expect(bucketKey('reply', null)).toBe('reply:unknown:0');
  });
});

describe('decide', () => {
  it('sends an easy, confident message to the device', () => {
    const d = decide('reply', sig(), undefined, cfg());
    expect(d.side).toBe('device');
    expect(d.score).toBeCloseTo(0.96, 3);
    expect(d.threshold).toBe(0.6);
    expect(d.thresholdSource).toBe('default');
  });

  it('sends a hard, negative message to the cloud', () => {
    const d = decide('reply', sig({ complexity: 5, sentiment: 'negative' }), undefined, cfg());
    expect(d.side).toBe('cloud');
    expect(d.factors).toMatchObject({ complexity: 0, sentiment: 0 });
  });

  it('treats missing triage as unsure and leans cloud', () => {
    const d = decide('reply', null, undefined, cfg());
    expect(d.side).toBe('cloud');
    expect(d.bucket).toBe('reply:unknown:0');
    expect(d.score).toBeCloseTo(0.8 * 0.3 + 0.2 * 0.8);
  });

  it('routes exactly-at-threshold to device and just-below to cloud', () => {
    const { score } = decide('reply', sig(), undefined, cfg());
    expect(decide('reply', sig(), undefined, cfg({ thresholdDefault: score })).side).toBe('device');
    expect(decide('reply', sig(), undefined, cfg({ thresholdDefault: score + 1e-9 })).side).toBe(
      'cloud',
    );
  });

  it('uses the learned pass rate in the score', () => {
    const good = decide('reply', sig(), { n: 50, passes: 50, updatedAt: 0 }, cfg());
    const bad = decide('reply', sig(), { n: 50, passes: 10, updatedAt: 0 }, cfg());
    expect(good.score).toBeGreaterThan(bad.score);
  });

  it('applies the learned adjustment on top of the base threshold, clamped to 0..1', () => {
    const d = decide('reply', sig(), { n: 20, passes: 10, updatedAt: 0 }, cfg());
    expect(d.learnedAdjustment).toBeCloseTo(0.2);
    expect(d.threshold).toBeCloseTo(0.8);
    const high = decide(
      'reply',
      sig(),
      { n: 20, passes: 0, updatedAt: 0 },
      cfg({ thresholdOverrides: { reply: 0.95 } }),
    );
    expect(high.threshold).toBe(1);
  });

  it('maps complexity through the non-linear scale', () => {
    const f = (c: number) =>
      decide('reply', sig({ complexity: c }), undefined, cfg()).factors.complexity;
    expect([1, 2, 3, 4, 5].map(f)).toEqual([1, 0.85, 0.55, 0.2, 0]);
    expect(f(9)).toBe(0);
    expect(decide('reply', sig({ complexity: 4 }), undefined, cfg()).side).toBe('cloud');
    expect(decide('reply', sig({ complexity: 3 }), undefined, cfg()).side).toBe('device');
  });

  it('sends simple policy lookups (complexity 3, neutral, confident) to the device', () => {
    const d = decide('reply', sig({ complexity: 3 }), undefined, cfg());
    expect(d.side).toBe('device');
    expect(d.score).toBeCloseTo(0.69, 3);
  });

  it('lets a bucket that keeps failing spot-checks move even confident easy messages to cloud', () => {
    const failing = { n: 40, passes: 4, updatedAt: 0 };
    const d = decide('reply', sig(), failing, cfg());
    expect(d.learnedAdjustment).toBe(0.35);
    expect(d.side).toBe('cloud');
  });

  it('accepts custom weights', () => {
    const allPassRate = { ...DEFAULT_WEIGHTS, passRate: 1 };
    expect(decide('reply', sig(), undefined, cfg(), allPassRate).score).toBeCloseTo(0.8);
  });
});

describe('per-bucket overrides', () => {
  const overrides = {
    reply: 0.5,
    'reply:question': 0.7,
    'reply:question:2': 0.95,
  };

  it('picks the most specific key', () => {
    const c = cfg({ thresholdOverrides: overrides });
    expect(baseThreshold('reply:question:2', c)).toEqual({ value: 0.95, source: 'override' });
    expect(baseThreshold('reply:question:1', c)).toEqual({ value: 0.7, source: 'override' });
    expect(baseThreshold('reply:complaint:1', c)).toEqual({ value: 0.5, source: 'override' });
    expect(baseThreshold('other:question:1', c)).toEqual({ value: 0.6, source: 'default' });
  });

  it('can flip a decision for one bucket only', () => {
    const c = cfg({ thresholdOverrides: { 'reply:question:1': 0.97 } });
    expect(decide('reply', sig(), undefined, c).side).toBe('cloud');
    expect(decide('reply', sig({ intent: 'other' }), undefined, c).side).toBe('device');
  });
});

describe('learning helpers', () => {
  it('smooths pass rate with a prior', () => {
    expect(passRate(undefined)).toBeCloseTo(0.8);
    expect(passRate({ n: 1, passes: 0, updatedAt: 0 })).toBeCloseTo(4 / 6);
  });

  it('does not adjust below minSamples, raises weak and lowers strong buckets', () => {
    expect(learnedAdjustment(undefined, 0.9)).toBe(0);
    expect(learnedAdjustment({ n: 9, passes: 0, updatedAt: 0 }, 0.9)).toBe(0);
    expect(learnedAdjustment({ n: 20, passes: 0, updatedAt: 0 }, 0.9)).toBe(0.35);
    expect(learnedAdjustment({ n: 20, passes: 20, updatedAt: 0 }, 0.9)).toBeCloseTo(-0.05);
    expect(learnedAdjustment({ n: 20, passes: 20, updatedAt: 0 }, 0.1)).toBe(-0.35);
  });
});

describe('decisionReason', () => {
  const reason = (s: TriageSignals | null, c = cfg()) =>
    decisionReason(decide('reply', s, undefined, c), s);

  it('explains each outcome', () => {
    expect(reason(null)).toBe('triage:invalid');
    expect(reason(sig())).toBe('triage:score=0.96>=0.60');
    expect(reason(sig({ complexity: 4 }))).toBe('triage:complexity=4');
    expect(reason(sig({ complexity: 2, sentiment: 'negative' }))).toBe('triage:score=0.67>=0.60');
    expect(reason(sig({ complexity: 3, sentiment: 'negative' }))).toBe('triage:sentiment=negative');
    expect(
      reason(sig({ complexity: 2 }), cfg({ thresholdOverrides: { 'reply:question': 0.9 } })),
    ).toBe('bucket:threshold=0.90');
    expect(reason(sig({ complexity: 3 }), cfg({ thresholdDefault: 0.8 }))).toBe(
      'triage:score=0.69<0.80',
    );
  });
});
