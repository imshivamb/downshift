import {
  baseThreshold,
  DEFAULT_WEIGHTS,
  learnedAdjustment,
  type BucketStats,
  type DownshiftConfig,
  type StatsStore,
} from '@imshivamb/downshift';
import { db } from './db';

/**
 * Downshift's learned bucket stats, kept in this browser's IndexedDB so learning
 * survives reloads. Only counts: no message text.
 */
export class DexieStatsStore implements StatsStore {
  async get(bucket: string): Promise<BucketStats | undefined> {
    const r = await db.buckets.get(bucket);
    return r ? { n: r.n, passes: r.passes, updatedAt: r.updatedAt } : undefined;
  }

  async put(bucket: string, stats: BucketStats): Promise<void> {
    await db.buckets.put({ key: bucket, ...stats });
  }

  async all(): Promise<Record<string, BucketStats>> {
    const rows = await db.buckets.toArray();
    return Object.fromEntries(rows.map(({ key, ...s }) => [key, s]));
  }
}

export type Verdict = 'ungraded' | 'learning' | 'device' | 'cloud';

export interface TypeLearning {
  intent: string;
  n: number;
  passes: number;
  /** null until graded. */
  passRate: number | null;
  verdict: Verdict;
  /** Score Nano must reach for this question type, now and before learning. */
  threshold: number;
  baseThreshold: number;
}

/** What Downshift has learned about one question type (`reply:<intent>`). */
export function typeLearning(
  intent: string,
  stats: BucketStats | undefined,
  config: DownshiftConfig,
  task = 'reply',
): TypeLearning {
  const key = `${task}:${intent}`;
  const n = stats?.n ?? 0;
  const passes = stats?.passes ?? 0;
  const base = baseThreshold(key, config).value;
  const adj = learnedAdjustment(stats, config.targetPassRate, {
    ...DEFAULT_WEIGHTS,
    minSamples: config.learningMinSamples,
  });
  const verdict: Verdict =
    n === 0
      ? 'ungraded'
      : n < config.learningMinSamples
        ? 'learning'
        : passes / n >= config.targetPassRate
          ? 'device'
          : 'cloud';
  return {
    intent,
    n,
    passes,
    passRate: n ? passes / n : null,
    verdict,
    threshold: Math.min(1, Math.max(0, base + adj)),
    baseThreshold: base,
  };
}

/** Clears what Downshift learned on this laptop. The Firestore aggregate is unaffected. */
export async function resetLearning() {
  await db.transaction('rw', db.buckets, db.spotchecks, async () => {
    await db.buckets.clear();
    await db.spotchecks.clear();
  });
}
