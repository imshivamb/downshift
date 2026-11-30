import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, type DownshiftConfig } from '@imshivamb/downshift';
import { typeLearning } from './learning';
import { changedFields, describeChanges } from './tuning';

const config: DownshiftConfig = { ...DEFAULT_CONFIG, learningMinSamples: 5, targetPassRate: 0.9 };
const stats = (n: number, passes: number) => ({ n, passes, updatedAt: 0 });

describe('typeLearning', () => {
  it('moves from ungraded to learning to a verdict', () => {
    expect(typeLearning('size', undefined, config)).toMatchObject({
      verdict: 'ungraded',
      passRate: null,
      threshold: 0.6,
    });
    expect(typeLearning('size', stats(3, 1), config)).toMatchObject({
      verdict: 'learning',
      threshold: 0.6,
    });
  });

  it('sends failing types to the cloud more and keeps strong ones on device', () => {
    const weak = typeLearning('size', stats(5, 2), config);
    expect(weak.verdict).toBe('cloud');
    expect(weak.threshold).toBeGreaterThan(weak.baseThreshold);
    const strong = typeLearning('stock', stats(6, 6), config);
    expect(strong.verdict).toBe('device');
    expect(strong.threshold).toBeLessThan(strong.baseThreshold);
  });

  it('starts from a per-type override in Remote Config', () => {
    const c = { ...config, thresholdOverrides: { 'reply:return': 0.9 } };
    expect(typeLearning('return', undefined, c).baseThreshold).toBe(0.9);
  });
});

describe('Remote Config changes', () => {
  it('names what changed in seller terms', () => {
    const next = { ...config, thresholdDefault: 0.7, spotCheckRate: 0.5 };
    expect(changedFields(config, next)).toEqual(['thresholdDefault', 'spotCheckRate']);
    expect(describeChanges(config, next)).toBe('threshold 0.60 → 0.70, spot-check rate 10% → 50%');
    expect(describeChanges(config, { ...config })).toBeNull();
    expect(describeChanges(config, { ...config, preRouteMaxChars: 400 })).toBe('one more setting');
  });
});
