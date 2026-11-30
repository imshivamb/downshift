import type { FirebaseApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { doc, getFirestore, increment, serverTimestamp, setDoc } from 'firebase/firestore';

/**
 * Anonymous aggregate of spot-check results in Firestore:
 * `apps/{appId}/buckets/{task_intent_complexity}` with counters `n` and `passes`.
 * Only bucket names and counts are written: never message text, never answers. The
 * Firestore rules (firebase/firestore.rules) only accept +1 increments of these fields.
 */
export interface SpotCheckAggregate {
  /** Adds one grade to a bucket. Never throws; failures are kept in `lastError`. */
  record(bucket: string, passed: boolean): Promise<void>;
  readonly lastError: unknown;
}

/** `reply:size:2` -> `reply_size_2`; anything outside [a-z0-9_-] becomes `-`. */
export function bucketDocId(bucket: string): string {
  return bucket
    .toLowerCase()
    .replace(/:/g, '_')
    .replace(/[^a-z0-9_-]/g, '-')
    .slice(0, 80);
}

export function createSpotCheckAggregate(
  app: FirebaseApp,
  { appId = 'downshift' }: { appId?: string } = {},
): SpotCheckAggregate {
  const db = getFirestore(app);
  const auth = getAuth(app);
  let signedIn: Promise<unknown> | null = null;
  let lastError: unknown = null;
  // Anonymous auth: rules require a signed-in user, but nothing identifies the seller.
  const ensureAuth = () =>
    (signedIn ??= (auth.currentUser ? Promise.resolve() : signInAnonymously(auth)).catch((e) => {
      signedIn = null; // retry on the next record
      throw e;
    }));

  return {
    get lastError() {
      return lastError;
    },
    async record(bucket, passed) {
      try {
        await ensureAuth();
        await setDoc(
          doc(db, 'apps', appId, 'buckets', bucketDocId(bucket)),
          { n: increment(1), passes: increment(passed ? 1 : 0), updatedAt: serverTimestamp() },
          { merge: true },
        );
        lastError = null;
      } catch (e) {
        lastError = e;
        console.warn('[downshift] spot-check aggregate not saved', e);
      }
    },
  };
}
