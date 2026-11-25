import { describe, expect, it, vi } from 'vitest';
import {
  cleanText,
  cloudCostUsd,
  costAvoidedUsd,
  DEFAULT_CONFIG,
  Emitter,
  estimateTokens,
  formatContext,
  formatPrompt,
  MemoryStatsStore,
  pricesKnown,
  resolveConfig,
  staticConfig,
} from '../src';

describe('cost', () => {
  const priced = { priceInputPer1k: 0.1, priceOutputPer1k: 0.4 };

  it('treats any price of 0 as unknown', () => {
    expect(pricesKnown({ priceInputPer1k: 0, priceOutputPer1k: 0.4 })).toBe(false);
    expect(pricesKnown({ priceInputPer1k: 0.1, priceOutputPer1k: 0 })).toBe(false);
    expect(costAvoidedUsd(true, { input: 1000, output: 1000 }, DEFAULT_CONFIG)).toBeNull();
    expect(cloudCostUsd({ input: 1000, output: 1000 }, DEFAULT_CONFIG)).toBeNull();
  });

  it('prices tokens per 1K, and avoids nothing when served in the cloud', () => {
    expect(cloudCostUsd({ input: 2000, output: 500 }, priced)).toBeCloseTo(0.4);
    expect(costAvoidedUsd(true, { input: 2000, output: 500 }, priced)).toBeCloseTo(0.4);
    expect(costAvoidedUsd(false, { input: 2000, output: 500 }, priced)).toBe(0);
  });
});

describe('config', () => {
  it('fills defaults and drops invalid values', () => {
    expect(resolveConfig({})).toEqual(DEFAULT_CONFIG);
    const c = resolveConfig({
      thresholdDefault: 7,
      thresholdOverrides: { a: 0.4, b: 2, c: 'x' },
      spotCheckRate: -1,
      maxDeviceInputTokens: Number.NaN,
      priceInputPer1k: 0.2,
      deviceKillSwitch: 'yes',
      instantDraft: false,
    });
    expect(c.thresholdDefault).toBe(0.6);
    expect(c.thresholdOverrides).toEqual({ a: 0.4 });
    expect(c.spotCheckRate).toBe(0.1);
    expect(c.maxDeviceInputTokens).toBe(1500);
    expect(c.priceInputPer1k).toBe(0.2);
    expect(c.deviceKillSwitch).toBe(false);
    expect(c.instantDraft).toBe(false);
    expect(resolveConfig({ thresholdOverrides: null }).thresholdOverrides).toEqual({});
    expect(resolveConfig({ thresholdOverrides: '{"a":0.5}' }).thresholdOverrides).toEqual({});
    expect(resolveConfig({ priceOutputPer1k: -1 }).priceOutputPer1k).toBe(0);
    expect(resolveConfig({ preRouteKeywords: [' refund ', '', 'x'] }).preRouteKeywords).toEqual([
      'refund',
      'x',
    ]);
    expect(resolveConfig({ preRouteKeywords: ['ok', 3] }).preRouteKeywords).toEqual(
      DEFAULT_CONFIG.preRouteKeywords,
    );
    expect(resolveConfig({ preRouteMaxChars: 0 }).preRouteMaxChars).toBe(0);
  });

  it('staticConfig returns a fixed snapshot', () => {
    expect(staticConfig({ deviceKillSwitch: true }).get().deviceKillSwitch).toBe(true);
    expect(staticConfig().get()).toEqual(DEFAULT_CONFIG);
  });
});

describe('prompt', () => {
  it('formats context and input into one turn', () => {
    expect(formatPrompt('hi')).toBe('hi');
    expect(formatPrompt('hi', 'shop facts')).toBe('Context:\nshop facts\n\nMessage:\nhi');
    expect(formatContext({ a: 1 })).toBe('{\n  "a": 1\n}');
    expect(formatContext('')).toBeNull();
    expect(formatContext(null)).toBeNull();
  });

  it('strips one pair of wrapping quotes only when safe', () => {
    expect(cleanText('  "Yes, it is in stock."  ')).toBe('Yes, it is in stock.');
    expect(cleanText('“Smart quotes”')).toBe('Smart quotes');
    expect(cleanText("'single'")).toBe('single');
    expect(cleanText('"We said "yes" already"')).toBe('"We said "yes" already"');
    expect(cleanText('No quotes')).toBe('No quotes');
    expect(cleanText('"')).toBe('"');
  });
});

describe('tokens', () => {
  it('estimates ~4 chars per token', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
  });
});

describe('MemoryStatsStore', () => {
  it('stores copies', async () => {
    const s = new MemoryStatsStore();
    const stats = { n: 1, passes: 1, updatedAt: 1 };
    await s.put('b', stats);
    stats.n = 99;
    expect(await s.get('b')).toEqual({ n: 1, passes: 1, updatedAt: 1 });
    expect(await s.get('missing')).toBeUndefined();
    expect(await s.all()).toEqual({ b: { n: 1, passes: 1, updatedAt: 1 } });
  });
});

describe('Emitter', () => {
  it('subscribes, unsubscribes and isolates throwing listeners', () => {
    const e = new Emitter<{ ping: number }>();
    const a = vi.fn();
    const b = vi.fn(() => {
      throw new Error('listener bug');
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const off = e.on('ping', a);
    e.on('ping', b);
    e.emit('ping', 1);
    expect(a).toHaveBeenCalledWith(1);
    expect(error).toHaveBeenCalledOnce();
    off();
    e.off('ping', b);
    e.emit('ping', 2);
    expect(a).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('emitting with no listeners is a no-op', () => {
    expect(() => new Emitter<{ x: 1 }>().emit('x', 1)).not.toThrow();
  });
});
