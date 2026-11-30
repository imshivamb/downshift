import type { BucketStats, StatsStore } from './types';

/** In-memory StatsStore. Apps persist stats with their own store (e.g. IndexedDB). */
export class MemoryStatsStore implements StatsStore {
  private readonly buckets = new Map<string, BucketStats>();

  async get(bucket: string): Promise<BucketStats | undefined> {
    return this.buckets.get(bucket);
  }

  async put(bucket: string, stats: BucketStats): Promise<void> {
    this.buckets.set(bucket, { ...stats });
  }

  async all(): Promise<Record<string, BucketStats>> {
    return Object.fromEntries(this.buckets);
  }
}
