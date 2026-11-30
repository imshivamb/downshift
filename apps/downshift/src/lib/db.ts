import Dexie, { type EntityTable } from 'dexie';
import type { BucketStats, CheckReport, Grade, Route, ServedBy } from '@imshivamb/downshift';
import type { ShopProfile } from './shop';

/**
 * Everything the app stores lives here, in this browser's IndexedDB. Customer messages
 * and replies never leave the device except as the prompt of a cloud call; nothing here
 * is ever written to Firestore.
 */

export type Channel = 'instagram' | 'whatsapp' | 'email';
export type Priority = 'high' | 'normal' | 'low';
export type Language = 'en' | 'hinglish' | 'hi';
/** `archived`: put away without a reply (spam). */
export type MessageStatus = 'queued' | 'drafting' | 'ready' | 'sent' | 'archived';

/** What Downshift produced for a message. */
export interface ReplyRecord {
  text: string;
  /** The on-device draft shown before a cloud reply, when there was one. */
  draft: string | null;
  route: Route;
  /** Downshift's machine-readable reason, e.g. `rule:keyword=refund`. */
  reason: string;
  servedBy: ServedBy;
  latencyMs: number;
  firstTextMs: number;
  deviceQueueMs: number;
  /** Device answer checks (or advisory checks on a cloud answer). */
  checks: CheckReport | null;
  tokens: { input: number; output: number; estimated: boolean };
  costAvoidedUsd: number | null;
  /** Drafted while the browser was offline. */
  offline: boolean;
  cloudFallback: string | null;
  at: number;
  /** The Downshift run that wrote it (matches spot-check events). */
  runId?: number;
  /** Routing bucket (`reply:intent:complexity`); null when a rule settled the route. */
  bucket?: string | null;
  /** How the route was decided, when the router scored it. */
  decision?: {
    score: number;
    threshold: number;
    learnedAdjustment: number;
    /** The stats it learned from: the bucket or its question type. */
    statsBucket: string;
  } | null;
  /** The cloud's grade of this on-device reply, when it was spot-checked. */
  spotCheck?: ReplySpotCheck | null;
}

export interface ReplySpotCheck {
  state: 'queued' | 'done' | 'failed';
  /** Asked for by the seller, rather than sampled. */
  manual: boolean;
  score: number | null;
  passed: boolean | null;
  issue: string | null;
  at: number;
}

/** One cloud grade of an on-device reply: the learning log. */
export interface SpotCheckRecord {
  id?: number;
  messageId: string | null;
  customer: string | null;
  intent: string;
  bucket: string;
  grade: Grade;
  passed: boolean;
  manual: boolean;
  /** The bucket's threshold before and after this grade. */
  threshold: { before: number; after: number } | null;
  /** The question type's stats after this grade. */
  typeStats: BucketStats | null;
  at: number;
}

/** Learned pass rates, keyed by bucket (`reply:size:2`) and question type (`reply:size`). */
export interface BucketRecord extends BucketStats {
  key: string;
}

export interface StoredMessage {
  id: string;
  /** Arrival order. */
  seq: number;
  customer: string;
  handle: string;
  channel: Channel;
  text: string;
  receivedAt: number;
  status: MessageStatus;
  unread: boolean;
  intent: string;
  priority: Priority;
  language: Language;
  sentiment: 'positive' | 'neutral' | 'negative' | null;
  reply: ReplyRecord | null;
  /** The seller's edited reply, when they changed the draft. */
  edited: string | null;
  /**
   * Looks like spam: no reply was drafted, so nothing from the shop reaches the sender.
   * Missing on records stored before spam screening.
   */
  spam?: boolean;
  /** The seller chose "Reply anyway" on a spam message: draft without screening. */
  replyAnyway?: boolean;
  /** Set when a message drafted offline would normally have needed the cloud. */
  needsReview: string | null;
  error: string | null;
  sentAt: number | null;
}

/** A seller edit of a drafted reply: a quality signal for later. */
export interface EditRecord {
  id?: number;
  messageId: string;
  original: string;
  edited: string;
  route: Route;
  reason: string;
  intent: string;
  at: number;
}

export interface ShopRecord {
  id: 'current';
  profile: ShopProfile;
  updatedAt: number;
}

export interface MetaRecord {
  key: string;
  value: unknown;
}

export const db = new Dexie('downshift') as Dexie & {
  messages: EntityTable<StoredMessage, 'id'>;
  edits: EntityTable<EditRecord, 'id'>;
  shop: EntityTable<ShopRecord, 'id'>;
  meta: EntityTable<MetaRecord, 'key'>;
  buckets: EntityTable<BucketRecord, 'key'>;
  spotchecks: EntityTable<SpotCheckRecord, 'id'>;
};

db.version(1).stores({
  messages: 'id, seq, status',
  edits: '++id, messageId, at',
  shop: 'id',
  meta: 'key',
});

db.version(2).stores({
  buckets: 'key',
  spotchecks: '++id, at, messageId',
});

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined;
}

export async function setMeta(key: string, value: unknown) {
  await db.meta.put({ key, value });
}
