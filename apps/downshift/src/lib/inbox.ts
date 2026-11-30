import {
  applyRules,
  DownshiftError,
  estimateTokens,
  type RunResult,
  type SpotCheckOutcome,
} from '@imshivamb/downshift';
import { toast } from 'sonner';
import { db, type ReplySpotCheck, type StoredMessage } from './db';
import { DEMO_MESSAGES, type DemoMessage } from './demo-messages';
import type { Runtime } from './downshift';
import { chromeLanguageDetector } from './language';
import {
  guessIntent,
  INTENT_LABELS,
  languageOf,
  priorityOf,
  resolveIntent,
  routeLabel,
} from './labels';
import { personalDetails } from './privacy';
import { getShop, shopFacts } from './shop';
import type { TaskName } from './tasks';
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
/** Run id -> message id, for sampled spot-checks still being graded. */
const pendingGrades = new Map<number, string>();
/** Message id -> its result being saved (a grade must not land before its reply). */
const saves = new Map<string, Promise<unknown>>();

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

  ds.on('spotcheck', (o) => {
    if (o.manual || o.id === null) return; // gradeReply handles its own
    const msgId = pendingGrades.get(o.id);
    if (!msgId) return;
    pendingGrades.delete(o.id);
    void Promise.resolve(saves.get(msgId)).then(() => applyGrade(msgId, o));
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
    .run(taskFor(msg), {
      input: msg.text,
      context: shopFacts(),
      onStart: (rid) => {
        runId = rid;
        runs.set(rid, id);
      },
    })
    .then((result) => {
      const saving = saveResult(msg, result, offline);
      saves.set(id, saving);
      return saving.finally(() => saves.delete(id));
    })
    .catch((e: unknown) =>
      db.messages.update(id, { status: 'ready', error: draftError(msg, e) }).then(() => undefined),
    )
    .finally(() => {
      clearLive(id);
      releasers.delete(id);
      if (runId !== null) runs.delete(runId);
      release();
    });
  await Promise.race([done, deviceFree]);
}

/** Personal details pin a message to this laptop (when the shop keeps that setting on). */
function taskFor(msg: StoredMessage): TaskName {
  if (msg.replyAnyway) return 'replyAnyway';
  const pin = getShop().keepPersonalOnDevice ?? true;
  return pin && personalDetails(msg.text).length ? 'replyPrivate' : 'reply';
}

function draftError(msg: StoredMessage, e: unknown): string {
  if (e instanceof DownshiftError && e.code === 'device-unavailable') {
    const what = personalDetails(msg.text).join(' and ') || 'personal details';
    return `This message has a ${what}, so it stays on this laptop, but Gemini Nano isn’t available in this browser. Reply by hand, or turn off the privacy pin in Shop → Privacy.`;
  }
  return errorMessage(e);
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
      runId: r.id,
      bucket: r.bucket,
      decision: r.decision
        ? {
            score: r.decision.score,
            threshold: r.decision.threshold,
            learnedAdjustment: r.decision.learnedAdjustment,
            statsBucket: r.decision.statsBucket,
          }
        : null,
      spotCheck: r.spotCheck === 'queued' ? queuedCheck(false) : null,
    },
  });
  if (r.spotCheck === 'queued') pendingGrades.set(r.id, msg.id);
}

// --- Spot-checks: the cloud grades on-device replies, and Downshift learns. ---

const queuedCheck = (manual: boolean): ReplySpotCheck => ({
  state: 'queued',
  manual,
  score: null,
  passed: null,
  issue: null,
  at: Date.now(),
});

const setSpotCheck = (id: string, check: ReplySpotCheck) =>
  db.messages.update(id, (m) => {
    if (m.reply) m.reply.spotCheck = check;
  });

/** Asks the cloud to grade an on-device reply now. It counts toward learning. */
export async function gradeReply(id: string) {
  const msg = await db.messages.get(id);
  if (!msg?.reply || !rt) return;
  await setSpotCheck(id, queuedCheck(true));
  const o = await rt.ds.spotCheck({
    task: 'reply',
    input: msg.text,
    context: shopFacts(),
    text: msg.reply.text,
    bucket: msg.reply.bucket ?? null,
    ...(msg.reply.runId !== undefined ? { id: msg.reply.runId } : {}),
  });
  await applyGrade(id, o);
}

async function applyGrade(msgId: string, o: SpotCheckOutcome) {
  const msg = await db.messages.get(msgId);
  // A regenerated reply is a different answer: drop a late grade of the old one.
  if (!msg?.reply || (o.id !== null && msg.reply.runId !== undefined && msg.reply.runId !== o.id)) {
    return;
  }
  const check: ReplySpotCheck = o.grade
    ? {
        state: 'done',
        manual: o.manual,
        score: o.grade.score,
        passed: o.passed,
        issue: o.grade.issue || null,
        at: Date.now(),
      }
    : {
        state: 'failed',
        manual: o.manual,
        score: null,
        passed: null,
        issue: o.error,
        at: Date.now(),
      };
  await setSpotCheck(msgId, check);
  if (!o.grade || o.passed === null || !o.bucket) return;
  await db.spotchecks.add({
    messageId: msgId,
    customer: msg.customer,
    intent: o.bucket.split(':')[1] ?? 'other',
    bucket: o.bucket,
    grade: o.grade,
    passed: o.passed,
    manual: o.manual,
    threshold: o.threshold,
    typeStats: o.typeStats,
    at: Date.now(),
  });
  announceLearning(o);
}

/** Says so when a grade changed where a question type goes. */
function announceLearning(o: SpotCheckOutcome) {
  const t = o.threshold;
  const s = o.typeStats;
  if (!t || !s || !o.bucket || Math.abs(t.after - t.before) < 0.005) return;
  const intent = o.bucket.split(':')[1] ?? 'other';
  const name = `${INTENT_LABELS[intent] ?? intent} questions`;
  if (t.after > t.before) {
    toast(
      `${name}: Gemini Nano got ${s.n - s.passes} of ${s.n} spot-checks wrong, so more of these will go to the cloud.`,
    );
  } else {
    toast(
      `${name}: ${Math.round((s.passes / s.n) * 100)}% of spot-checks passed, so more of these stay on this laptop.`,
    );
  }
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
