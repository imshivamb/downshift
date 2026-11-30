import { describe, expect, it } from 'vitest';
import type { RunResult, SpotCheckOutcome } from '@imshivamb/downshift';
import { addResult, addSpotCheck, emptyTotals, median, summarizeTotals } from '../src/totals';

const result = (over: Partial<RunResult>) =>
  ({
    route: 'device',
    servedBy: 'ON_DEVICE',
    latencyMs: 1000,
    costAvoidedUsd: 0.001,
    skipped: null,
    ...over,
  }) as RunResult;

describe('dashboard totals', () => {
  it('counts routes, cascades, cost and latency', () => {
    let t = emptyTotals();
    t = addResult(t, result({}));
    t = addResult(t, result({ latencyMs: 3000 }));
    t = addResult(
      t,
      result({ route: 'device->cloud', servedBy: 'IN_CLOUD', costAvoidedUsd: 0, latencyMs: 5000 }),
    );
    t = addResult(t, result({ skipped: 'spam' }));
    t = addSpotCheck(t, { passed: true } as SpotCheckOutcome);
    t = addSpotCheck(t, { passed: false } as SpotCheckOutcome);
    t = addSpotCheck(t, { passed: null } as SpotCheckOutcome);
    const s = summarizeTotals(t);
    expect(s).toMatchObject({
      requests: 3,
      cloudCalls: 1,
      cascades: 1,
      deviceP50Ms: 2000,
      cloudP50Ms: 5000,
      spotChecks: 2,
      spotCheckPassPct: 50,
    });
    expect(s.onDevicePct).toBeCloseTo(66.67, 1);
    expect(s.costAvoidedUsd).toBeCloseTo(0.002);
  });

  it('reports unknown cost when prices are not set', () => {
    const t = addResult(emptyTotals(), result({ costAvoidedUsd: null }));
    expect(summarizeTotals(t).costAvoidedUsd).toBeNull();
    expect(median([])).toBeNull();
  });
});
