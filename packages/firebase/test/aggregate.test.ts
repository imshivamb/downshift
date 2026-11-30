import { describe, expect, it } from 'vitest';
import { bucketDocId } from '../src/aggregate';

describe('bucketDocId', () => {
  it('maps bucket keys to safe Firestore ids', () => {
    expect(bucketDocId('reply:size:2')).toBe('reply_size_2');
    expect(bucketDocId('Reply:Order Status/1')).toBe('reply_order-status-1');
  });
});
