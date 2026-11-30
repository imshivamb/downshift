import { describe, expect, it } from 'vitest';
import {
  checkFacts,
  LAB_ITEMS,
  percentile,
  summarize,
  toMarkdown,
  type ItemResult,
  type RunRecord,
} from './lab';

const item = (over: Partial<ItemResult>): ItemResult => ({
  id: 'e01',
  text: '',
  route: 'device',
  reason: '',
  servedBy: 'ON_DEVICE',
  latencyMs: 1000,
  firstTextMs: 500,
  cascade: false,
  cloudCalls: 0,
  costUsd: 0,
  factsOk: true,
  missingFacts: [],
  grade: null,
  error: null,
  ...over,
});
const run = (kind: RunRecord['kind'], items: ItemResult[]): RunRecord => ({
  kind,
  startedAt: 0,
  finishedAt: 1,
  graded: false,
  items,
});

describe('dataset', () => {
  it('is labeled consistently', () => {
    expect(LAB_ITEMS.length).toBeGreaterThanOrEqual(30);
    expect(new Set(LAB_ITEMS.map((i) => i.id)).size).toBe(LAB_ITEMS.length);
    for (const i of LAB_ITEMS) {
      expect(['easy', 'medium', 'hard']).toContain(i.difficulty);
      expect(['device', 'cloud']).toContain(i.expectedRoute);
    }
  });
});

describe('checkFacts', () => {
  it('matches any string in each group, ignoring commas, spaces and ₹', () => {
    expect(checkFacts('It is ₹1,850 for the set.', [['1850']]).ok).toBe(true);
    expect(checkFacts('Free over ₹1,500, else ₹80', [['1500'], ['80']]).ok).toBe(true);
    expect(checkFacts('Delivery takes 3–5 days', [['3-5']]).ok).toBe(true);
    expect(checkFacts('Price is ₹499', [['1299'], ['499']])).toEqual({
      ok: false,
      missing: ['1299'],
    });
  });

  it('only matches single-letter sizes as whole words', () => {
    expect(checkFacts('Team Studio Meera', [['M']]).ok).toBe(false);
    expect(checkFacts('Size M fits a 30 waist.', [['M']]).ok).toBe(true);
  });
});

describe('summaries', () => {
  it('computes percentiles', () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([1, 2, 3, 4], 50)).toBe(2);
    expect(percentile([1, 2, 3, 4, 100], 95)).toBe(100);
  });

  it('summarizes a run and compares cost with all-cloud', () => {
    const cloud = run('cloud', [
      item({ id: 'e01', servedBy: 'IN_CLOUD', cloudCalls: 1, costUsd: 0.002 }),
      item({ id: 'h01', servedBy: 'IN_CLOUD', cloudCalls: 1, costUsd: 0.002 }),
    ]);
    const ds = run('downshift', [
      item({ id: 'e01' }),
      item({ id: 'h01', servedBy: 'IN_CLOUD', cloudCalls: 1, costUsd: 0.002, factsOk: false }),
      item({ id: 'h02', error: 'quota' }),
    ]);
    const s = summarize(ds);
    expect(s).toMatchObject({
      n: 3,
      errors: 1,
      onDevicePct: 50,
      factsPct: 50,
      cloudCalls: 1,
      routingPct: 100,
    });
    const md = toMarkdown({ cloud, downshift: ds });
    expect(md).toContain('| | All cloud | Downshift |');
    expect(md).toContain('| Cloud cost vs all-cloud | 100% | 50% |');
  });
});
