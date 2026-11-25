import { applyRules, estimateTokens, type RunResult } from '@imshivamb/downshift';
import { toast } from 'sonner';
import { db, type StoredMessage } from './db';
import { DEMO_MESSAGES, type DemoMessage } from './demo-messages';
import type { Runtime } from './downshift';
import { chromeLanguageDetector } from './language';
import { guessIntent, languageOf, priorityOf, resolveIntent, routeLabel } from './labels';
import { shopFacts } from './shop';
import { clearLive, setLive, useApp } from './store';

/**
 * The inbox pipeline. Messages are drafted one at a time, in arrival order, because the
 * on-device model runs one call at a time. A message hands the device to the next one as
 * soon as it no longer needs it: when it is routed to the cloud (after its draft) or
 * cascades, the next message starts on-device while the cloud call finishes.
 */

let rt: Runtime | null = null;
const queue: string[] = [];
let pumping = false;
/** Downshift request id -> message id. */
const runs = new Map<number, string>();
/** Message id -> "check whether the device is free yet". */
const releasers = new Map<string, () => void>();

const syncQueue = () => useApp.getState().set({ queue: [...queue] });
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function startInbox(runtime: Runtime) {
  if (rt) return;
  rt = runtime;
  const { ds } = runtime;

  ds.on('route', ({ id, side, reason }) => {
    const msg = runs.get(id);
    if (!msg) return;
    setLive(msg, { phase: side === 'cloud' ? 'drafting' : 'writing', side, reason });
    if (side === 'cloud') releasers.get(msg)?.();
  });
  ds.on('draft', ({ id, text }) => {
    const msg = runs.get(id);
    if (msg && useApp.getState().live[msg]) setLive(msg, { draft: text });
  });
  ds.on('cascade', ({ id, deviceText }) => {
    const msg = runs.get(id);
    if (!msg) return;
    setLive(msg, { phase: 'cascade', side: 'cloud', deviceText });
    releasers.get(msg)?.();
  });

  window.addEventListener('online', () => {
    useApp.getState().set({ online: true });
    void redraftFlagged();
  });
  window.addEventListener('offline', () => useApp.getState().set({ online: false }));

  // Pick up anything a reload interrupted.
  const unfinished = await db.messages.where('status').anyOf('queued', 'drafting').sortBy('seq');
  enqueue(unfinished.map((m) => m.id));
}

export function enqueue(ids: string[], opts: { front?: boolean } = {}) {
  const fresh = ids.filter((id) => !queue.includes(id));
  if (opts.front) queue.unshift(...fresh);
  else queue.push(...fresh);
  syncQueue();
  void pump();
}

/** Drops everything waiting (the demo reset). A message already drafting finishes. */
export function clearQueue() {
  queue.length = 0;
  syncQueue();
}

async function pump() {
  if (pumping || !rt) return;
  pumping = true;
  try {
    while (queue.length) {
      const id = queue.shift()!;
      syncQueue();
      await processOne(id).catch(() => undefined);
    }
  } finally {
    pumping = false;
  }
}

/** Resolves when this message no longer needs the device, or when it is done. */
async function processOne(id: string): Promise<void> {
  const runtime = rt!;
  const msg = await db.messages.get(id);
  if (!msg || msg.status === 'sent' || msg.status === 'archived') return;
  await db.messages.update(id, { status: 'drafting', error: null });
  setLive(id, { phase: 'reading', startedAt: Date.now() });
  const offline = !navigator.onLine;

  let release!: () => void;
  const deviceFree = new Promise<void>((r) => (release = r));
  const poll = () => (runtime.ds.deviceBusy() ? setTimeout(poll, 120) : release());
  releasers.set(id, poll);

  let runId: number | null = null;
  const done = runtime.ds
    .run(msg.replyAnyway ? 'replyAnyway' : 'reply', {
      input: msg.text,
      context: shopFacts(),
      onStart: (rid) => {
        runId = rid;
        runs.set(rid, id);
      },
    })
    .then((result) => saveResult(msg, result, offline))
    .catch((e: unknown) =>
      db.messages.update(id, { status: 'ready', error: errorMessage(e) }).then(() => undefined),
    )
    .finally(() => {
      clearLive(id);
      releasers.delete(id);
      if (runId !== null) runs.delete(runId);
      release();
    });
  await Promise.race([done, deviceFree]);
}

async function saveResult(msg: StoredMessage, r: RunResult, offline: boolean) {
  const triage = r.triage?.valid ? r.triage.signals : null;
  if (r.skipped === 'spam') {
    await db.messages.update(msg.id, {
      status: 'ready',
      spam: true,
      intent: 'spam',
      priority: 'low',
      reply: null,
      edited: null,
      error: null,
      needsReview: null,
    });
    return;
  }
  const intent = resolveIntent(triage?.intent ?? null, msg.text);
  const sentiment = triage?.sentiment ?? msg.sentiment;
  const wasOffline = offline || r.reason === 'rule:offline';
  await db.messages.update(msg.id, {
    status: 'ready',
    intent,
    sentiment,
    priority: priorityOf(intent, msg.text, sentiment),
    spam: false,
    edited: null,
    error: null,
    needsReview: wasOffline ? await reviewReason(msg.text, r) : null,
    reply: {
      text: r.text,
      draft: r.draft,
      route: r.route,
      reason: r.reason,
      servedBy: r.servedBy,
      latencyMs: r.latencyMs,
      firstTextMs: r.timings.firstTextMs,
      deviceQueueMs: r.timings.deviceQueueMs,
      checks: r.checks,
      tokens: r.tokens,
      costAvoidedUsd: r.costAvoidedUsd,
      offline: wasOffline,
      cloudFallback: r.cloudFallback?.error ?? null,
      at: Date.now(),
    },
  });
}

/**
 * Offline, everything drafts on-device. Flag the replies that would normally have gone
 * to the cloud (same pre-routing rules, as if online), or that failed a check.
 */
async function reviewReason(text: string, r: RunResult): Promise<string | null> {
  const failed = r.checks && !r.checks.passed ? r.checks.failed[0]?.check : null;
  if (failed) return `Drafted offline and failed a check (${failed}).`;
  if (!rt) return null;
  const detector = chromeLanguageDetector();
  const rule = await applyRules({
    privacy: 'normal',
    pinned: undefined,
    input: text,
    promptTokens: estimateTokens(text),
    config: rt.rc.get(),
    online: true,
    deviceAvailable: async () => true,
    ...(detector ? { languageDetector: detector } : {}),
    deviceLanguages: ['en'],
  });
  if (rule?.side === 'cloud') {
    return `Drafted offline. This usually goes to the cloud (${routeLabel('cloud', rule.reason, languageOf(text)).short}).`;
  }
  return null;
}

async function redraftFlagged() {
  const flagged = (await db.messages.where('status').equals('ready').toArray()).filter(
    (m) => m.needsReview && !m.edited,
  );
  if (!flagged.length) return;
  toast(
    `Back online. Redrafting ${flagged.length} flagged ${flagged.length === 1 ? 'reply' : 'replies'} with the cloud.`,
  );
  await regenerate(flagged.map((m) => m.id));
}

// --- Seller actions ---

export async function regenerate(ids: string[]) {
  await db.messages.bulkUpdate(
    ids.map((id) => ({ key: id, changes: { status: 'queued' as const } })),
  );
  enqueue(ids, { front: true });
}

export async function markSent(id: string, sent = true) {
  await db.messages.update(id, {
    status: sent ? 'sent' : 'ready',
    sentAt: sent ? Date.now() : null,
  });
}

/** Puts a spam message away without replying. `false` brings it back. */
export async function archive(id: string, archived = true) {
  await db.messages.update(id, { status: archived ? 'archived' : 'ready' });
}

/** The seller overrides spam screening: draft a reply as for any other message. */
export async function replyAnyway(id: string) {
  await db.messages.update(id, {
    spam: false,
    replyAnyway: true,
    status: 'queued',
    intent: 'other',
    priority: 'normal',
  });
  enqueue([id], { front: true });
}

export async function markRead(id: string) {
  await db.messages.update(id, { unread: false });
}

/** Saves a seller edit, and logs it as a quality signal. */
export async function saveEdit(msg: StoredMessage, text: string) {
  if (!msg.reply) return;
  const original = msg.edited ?? msg.reply.text;
  if (text.trim() === original.trim()) return;
  const edited = text.trim() === msg.reply.text.trim() ? null : text;
  await db.transaction('rw', db.messages, db.edits, async () => {
    await db.messages.update(msg.id, { edited });
    await db.edits.add({
      messageId: msg.id,
      original: msg.reply!.text,
      edited: text,
      route: msg.reply!.route,
      reason: msg.reply!.reason,
      intent: msg.intent,
      at: Date.now(),
    });
  });
}

// --- Messages arriving ---

/**
 * Stores an arriving message. Obvious spam is screened right here, with no model call;
 * anything else is queued for drafting (Nano can still classify it as spam).
 */
export async function receive(demo: DemoMessage, receivedAt = Date.now()) {
  const seq = DEMO_MESSAGES.findIndex((d) => d.id === demo.id) + 1;
  const intent = guessIntent(demo.text);
  const spam = intent === 'spam';
  const msg: StoredMessage = {
    id: demo.id,
    seq,
    customer: demo.customer,
    handle: demo.handle,
    channel: demo.channel,
    text: demo.text,
    receivedAt,
    status: spam ? 'ready' : 'queued',
    spam,
    unread: true,
    intent,
    priority: priorityOf(intent, demo.text, null),
    language: languageOf(demo.text),
    sentiment: null,
    reply: null,
    edited: null,
    needsReview: null,
    error: null,
    sentAt: null,
  };
  await db.messages.put(msg);
  return msg;
}
