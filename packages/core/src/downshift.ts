import { MemoryStatsStore } from './stats';
import { staticConfig } from './config';
import { costAvoidedUsd } from './cost';
import {
  baseThreshold,
  bucketKey,
  decide,
  decisionReason,
  DEFAULT_WEIGHTS,
  learnedAdjustment,
  type DecideWeights,
} from './decide';
import { Emitter, type DownshiftEvents, type Listener } from './emitter';
import {
  capDraft,
  cleanText,
  DRAFT_RULES,
  dropUnsupportedStatusClaims,
  formatContext,
  formatPrompt,
} from './prompt';
import { applyRules } from './rules';
import { parseJsonLoose } from './schema';
import { runChecks, schemaValid } from './checks';
import { estimateTokens } from './tokens';
import {
  buildGradeRequest,
  gradePassed,
  intentBucket,
  learningStats,
  parseGrade,
  recordGrade,
} from './spotcheck';
import {
  buildMergedRequest,
  buildTriageRequest,
  DEFAULT_INTENTS,
  extractEarlySignals,
  extractPartialReply,
  parseMerged,
  parseTriage,
} from './triage';
import type {
  BucketStats,
  CheckReport,
  ConfigSource,
  DownshiftConfig,
  SpotCheckOutcome,
  Decision,
  LanguageDetector,
  ModelAdapter,
  ModelRequest,
  ModelResponse,
  ModelStream,
  Route,
  RouterMode,
  RunResult,
  ServedBy,
  Side,
  StatsStore,
  TaskDefinition,
  TriageOutcome,
  TriageSignals,
} from './types';

export interface CreateDownshiftOptions<T extends Record<string, TaskDefinition>> {
  adapter: ModelAdapter;
  tasks: T;
  /** Defaults to built-in defaults (prices unknown). */
  config?: ConfigSource;
  /** Defaults to an in-memory store. */
  stats?: StatsStore;
  /** Enables the language rule. */
  languageDetector?: LanguageDetector;
  /** Languages the device model handles well. Default ['en']. */
  deviceLanguages?: readonly string[];
  /** Intents classification can return. Short values keep the device output small. */
  intents?: readonly string[];
  weights?: Partial<DecideWeights>;
  /**
   * 'merged' (default): one streamed device call returns classification + reply; the
   * route is decided as soon as the classification fields arrive.
   * 'two-call': a triage call, then the reply call. Tasks with their own schema always
   * use two-call.
   */
  mode?: RouterMode;
  /** Default: always online. Apps pass () => navigator.onLine. */
  isOnline?: () => boolean;
  /** Clock in ms. Default performance.now. */
  now?: () => number;
  /** Random source for spot-check sampling. Default Math.random. */
  random?: () => number;
}

/** An on-device answer to grade with the cloud (`ds.spotCheck`). */
export interface SpotCheckRequest {
  task: string;
  input: string;
  /** The full context the request had (the grader sees what the cloud would). */
  context?: unknown;
  /** The answer to grade. */
  text: string;
  /** The answer's bucket (RunResult.bucket). null grades without learning. */
  bucket: string | null;
  /** The run id, echoed on the `spotcheck` event. */
  id?: number;
}

export interface RunRequest {
  input: string;
  context?: unknown;
  /** Per-request override of the classification mode. */
  mode?: RouterMode;
  /**
   * Called synchronously with the request id, before any event for it is emitted, so
   * callers can match route/draft/cascade events to their own records.
   */
  onStart?: (id: number) => void;
}

export type DownshiftErrorCode = 'unknown-task' | 'device-unavailable' | 'privacy-violation';

export class DownshiftError extends Error {
  constructor(
    readonly code: DownshiftErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DownshiftError';
  }
}

export interface WarmUpResult {
  ok: boolean;
  ms: number;
  reason?: string;
}

export interface Downshift<T extends Record<string, TaskDefinition>> {
  run(task: keyof T & string, req: RunRequest): Promise<RunResult>;
  on<K extends keyof DownshiftEvents>(event: K, listener: Listener<DownshiftEvents[K]>): () => void;
  off<K extends keyof DownshiftEvents>(event: K, listener: Listener<DownshiftEvents[K]>): void;
  /**
   * Loads the on-device model with one tiny prompt so the first real request doesn't pay
   * the cold start. Runs through the normal device queue; never throws.
   */
  warmUp(): Promise<WarmUpResult>;
  /** Re-checks on-device availability now and caches the answer. */
  refreshDevice(): Promise<boolean>;
  /** Cached device availability, or null if not checked yet (or invalidated). */
  deviceStatus(): boolean | null;
  /** True while an on-device call is running or queued. */
  deviceBusy(): boolean;
  /** Bucket stats, for the dashboard. */
  stats(): Promise<Record<string, BucketStats>>;
  /**
   * Grades an on-device answer with the cloud now and learns from it, as a sampled
   * spot-check would. Never for device-only tasks. Resolves (never rejects) with the
   * outcome, which is also emitted as a `spotcheck` event.
   */
  spotCheck(req: SpotCheckRequest): Promise<SpotCheckOutcome>;
}

/** Stand-in response for a skipped run: nothing was answered. */
const EMPTY_ANSWER: ModelResponse = { text: '', servedBy: 'ON_DEVICE', latencyMs: 0 };

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The on-device model runs one call at a time: concurrent Nano calls slow each other
 * down badly. Calls queue FIFO; the lock is held until a stream fully ends, because the
 * device keeps generating even if nobody reads the rest.
 */
export class DeviceQueue {
  private running = false;
  private waiting: { priority: number; start: () => void }[] = [];

  get busy() {
    return this.running || this.waiting.length > 0;
  }

  /**
   * Higher priority runs first; equal priorities keep FIFO order. A running call is
   * never pre-empted: the SDK offers no way to stop an on-device generation.
   */
  run<R>(fn: () => Promise<R>, priority: number = PRIORITY.answer): Promise<R> {
    return new Promise<R>((resolve, reject) => {
      const start = () => {
        this.running = true;
        fn()
          .then(resolve, reject)
          .finally(() => {
            this.running = false;
            this.next();
          });
      };
      this.waiting.push({ priority, start });
      this.waiting.sort((a, b) => b.priority - a.priority); // stable sort keeps FIFO
      if (!this.running) this.next();
    });
  }

  private next() {
    this.waiting.shift()?.start();
  }
}

/** Device queue priorities: answers first, then warm-up, then drafts. */
export const PRIORITY = { answer: 2, warmup: 1, draft: 0 } as const;

/** The final answer, before it's assembled into a RunResult. */
interface Answer {
  res: ModelResponse;
  text: string;
  json?: unknown;
  route: Route;
  executeMs: number;
  cascadeMs: number | null;
  checks: CheckReport | null;
  doneAt: number;
  cloudFallback?: { error: string };
}

export function createDownshift<T extends Record<string, TaskDefinition>>(
  options: CreateDownshiftOptions<T>,
): Downshift<T> {
  const adapter = options.adapter;
  const configSource = options.config ?? staticConfig();
  const statsStore = options.stats ?? new MemoryStatsStore();
  const weights: DecideWeights = { ...DEFAULT_WEIGHTS, ...options.weights };
  const intents = options.intents ?? DEFAULT_INTENTS;
  const deviceLanguages = options.deviceLanguages ?? ['en'];
  const defaultMode = options.mode ?? 'merged';
  const isOnline = options.isOnline ?? (() => true);
  const now = options.now ?? (() => performance.now());
  const random = options.random ?? Math.random;
  const events = new Emitter<DownshiftEvents>();
  const queue = new DeviceQueue();
  let nextId = 1;

  // --- Device availability: checked once, cached, re-checked on refresh or failure. ---
  let devicePromise: Promise<boolean> | null = null;
  let deviceKnown: boolean | null = null;
  const deviceAvailable = (): Promise<boolean> =>
    (devicePromise ??= adapter.checkDevice().then(
      (v) => (deviceKnown = v),
      () => (deviceKnown = false),
    ));
  const invalidateDevice = () => {
    devicePromise = null;
    deviceKnown = null;
  };

  /** Per-request accounting shared by the helpers below. */
  interface Ctx {
    queueMs: number;
    notes: string[];
  }

  /**
   * One device call through the queue, streamed when the adapter supports it. `onText`
   * sees the accumulated text after every chunk. If opening the stream fails, falls back
   * to a plain run(). Device calls never fall back to the cloud inside the adapter:
   * Downshift handles every fallback itself, explicitly.
   */
  function deviceCall(
    ctx: Ctx,
    req: ModelRequest,
    onText?: (acc: string) => void | Promise<void>,
  ): Promise<ModelResponse> {
    const queued = now();
    const priority =
      req.label === 'draft'
        ? PRIORITY.draft
        : req.label === 'warmup'
          ? PRIORITY.warmup
          : PRIORITY.answer;
    return queue.run(async () => {
      ctx.queueMs += now() - queued;
      const strict = { ...req, allowFallback: false };
      let stream: ModelStream | null = null;
      if (adapter.stream) {
        try {
          stream = await adapter.stream('device', strict);
        } catch {
          stream = null;
        }
      }
      if (!stream) {
        const res = await adapter.run('device', strict);
        await onText?.(res.text);
        return res;
      }
      let acc = '';
      for await (const chunk of stream.chunks) {
        acc += chunk;
        await onText?.(acc);
      }
      return stream.response;
    }, priority);
  }

  /**
   * A cloud call that can't silently fall back to the device: failures surface here.
   * Retries once. A response the adapter still served on-device counts as a failure.
   */
  async function cloudCall(ctx: Ctx, req: ModelRequest): Promise<ModelResponse> {
    const strict = { ...req, allowFallback: false };
    const attempt = async () => {
      const res = await adapter.run('cloud', strict);
      if (res.servedBy !== 'IN_CLOUD') throw new Error('cloud call was served on-device');
      return res;
    };
    try {
      return await attempt();
    } catch (e) {
      ctx.notes.push(`cloud retry after: ${errorMessage(e)}`);
      return attempt();
    }
  }

  async function runTriage(ctx: Ctx, input: string): Promise<TriageOutcome> {
    const start = now();
    let res: ModelResponse;
    try {
      res = await deviceCall(ctx, buildTriageRequest(input, intents));
    } catch (e) {
      invalidateDevice();
      return {
        valid: false,
        errors: [`error: ${errorMessage(e)}`],
        raw: null,
        latencyMs: now() - start,
        servedBy: null,
      };
    }
    const latencyMs = now() - start;
    if (res.servedBy !== 'ON_DEVICE') invalidateDevice();
    const parsed = parseTriage(res.text, intents);
    return parsed.ok
      ? { valid: true, signals: parsed.signals, raw: res.text, latencyMs, servedBy: res.servedBy }
      : { valid: false, errors: parsed.errors, raw: res.text, latencyMs, servedBy: res.servedBy };
  }

  async function warmUp(): Promise<WarmUpResult> {
    const start = now();
    if (!(await deviceAvailable())) return { ok: false, ms: 0, reason: 'device unavailable' };
    try {
      await deviceCall(
        { queueMs: 0, notes: [] },
        {
          system: '',
          prompt: 'Reply with the single word OK.',
          label: 'warmup',
        },
      );
      return { ok: true, ms: now() - start };
    } catch (e) {
      invalidateDevice();
      return { ok: false, ms: now() - start, reason: errorMessage(e) };
    }
  }

  // --- Learning: bucket stats with back-off to the question type. ---

  const statsFor = async (bucket: string, config: DownshiftConfig) =>
    learningStats(
      { key: bucket, stats: await statsStore.get(bucket) },
      { key: intentBucket(bucket), stats: await statsStore.get(intentBucket(bucket)) },
      config.learningMinSamples,
    );

  /** The threshold a bucket's decisions currently use (base plus what it learned). */
  const effectiveThreshold = async (bucket: string, config: DownshiftConfig) => {
    const { stats } = await statsFor(bucket, config);
    const adj = learnedAdjustment(stats, config.targetPassRate, {
      ...weights,
      minSamples: config.learningMinSamples,
    });
    return Math.min(1, Math.max(0, baseThreshold(bucket, config).value + adj));
  };

  async function spotCheck(req: SpotCheckRequest, manual = true): Promise<SpotCheckOutcome> {
    const start = now();
    const def = options.tasks[req.task as keyof T & string];
    const out: SpotCheckOutcome = {
      id: req.id ?? null,
      task: def?.name ?? req.task,
      bucket: req.bucket,
      grade: null,
      passed: null,
      error: null,
      manual,
      typeStats: null,
      threshold: null,
      latencyMs: 0,
    };
    const done = () => {
      out.latencyMs = now() - start;
      events.emit('spotcheck', out);
      return out;
    };
    if (!def) {
      out.error = `Unknown task "${req.task}"`;
      return done();
    }
    if ((def.privacy ?? 'normal') !== 'normal') {
      out.error = 'Private tasks are never sent to the cloud for grading';
      return done();
    }
    try {
      const res = await cloudCall(
        { queueMs: 0, notes: [] },
        buildGradeRequest({
          instructions: def.system,
          input: req.input,
          facts: formatContext(req.context) ?? '',
          answer: req.text,
        }),
      );
      out.grade = parseGrade(res.text);
      if (!out.grade) throw new Error('the grader returned an invalid grade');
    } catch (e) {
      out.error = errorMessage(e);
      return done();
    }
    out.passed = gradePassed(out.grade);
    if (req.bucket) {
      const config = configSource.get();
      const before = await effectiveThreshold(req.bucket, config);
      const at = Date.now();
      const type = intentBucket(req.bucket);
      const keys = type === req.bucket ? [type] : [req.bucket, type];
      for (const key of keys) {
        await statsStore.put(key, recordGrade(await statsStore.get(key), out.passed, at));
      }
      out.typeStats = (await statsStore.get(type)) ?? null;
      out.threshold = { before, after: await effectiveThreshold(req.bucket, config) };
    }
    return done();
  }

  async function run(taskName: keyof T & string, req: RunRequest): Promise<RunResult> {
    const def = options.tasks[taskName];
    if (!def) throw new DownshiftError('unknown-task', `Unknown task "${taskName}"`);
    const id = nextId++;
    req.onStart?.(id);
    const task = def.name ?? taskName;
    const privacy = def.privacy ?? 'normal';
    const config = configSource.get();
    const online = isOnline();
    const start = now();
    const ctx: Ctx = { queueMs: 0, notes: [] };
    const format = (text: string) => (def.format ? def.format(text) : text);
    const finalText = (raw: string) => (def.schema ? raw.trim() : format(cleanText(raw)));

    // Cloud calls get the full context; device calls may get a smaller one (prefill is
    // the main cost of on-device latency).
    let deviceContext: unknown = req.context;
    if (def.deviceContext) {
      try {
        deviceContext = def.deviceContext(req.input, req.context);
      } catch {
        deviceContext = req.context;
      }
    }
    const schemaPart = def.schema ? { schema: def.schema } : {};
    const cloudRequest: ModelRequest = {
      system: def.system,
      prompt: formatPrompt(req.input, req.context),
      label: 'answer',
      ...schemaPart,
    };
    const deviceRequest: ModelRequest = {
      system: def.deviceSystem ?? def.system,
      prompt: formatPrompt(req.input, deviceContext),
      label: 'answer',
      ...schemaPart,
    };
    const tokensOf = (r: ModelRequest) => estimateTokens(`${r.system}\n${r.prompt}`);
    const promptTokens = tokensOf(deviceRequest);
    let deviceInputTokens: number | null = null;

    // --- Drafts: on-device text shown while a cloud answer is in flight. ---
    const draftSources = [req.input, formatContext(deviceContext) ?? ''];
    const draft = { text: null as string | null, firstAt: null as number | null };
    const emitDraft = (raw: string, done: boolean) => {
      const cleaned = dropUnsupportedStatusClaims(cleanText(raw), draftSources);
      if (done && cleaned.dropped.length) {
        ctx.notes.push(`draft sentences dropped: ${cleaned.dropped.join(' | ')}`);
      }
      const text = capDraft(format(cleaned.text));
      if (!text || (!done && text === draft.text)) return;
      draft.text = text;
      draft.firstAt ??= now();
      events.emit('draft', { id, task, text, done });
    };
    /** Starts a plain device draft; resolves to its final text (null if skipped/failed). */
    let draftDone: Promise<string | null> = Promise.resolve(null);
    const startPlainDraft = () => {
      if (!config.instantDraft || privacy !== 'normal') return;
      if (queue.busy) {
        ctx.notes.push('draft skipped: on-device model busy');
        return;
      }
      const draftReq: ModelRequest = {
        system: `${deviceRequest.system}\n${DRAFT_RULES}`,
        prompt: deviceRequest.prompt,
        label: 'draft',
      };
      draftDone = deviceCall(ctx, draftReq, (acc) => emitDraft(acc, false)).then(
        (res) => {
          emitDraft(res.text, true);
          return draft.text;
        },
        (e: unknown) => {
          invalidateDevice(); // a failed draft never fails the request
          ctx.notes.push(`draft failed: ${errorMessage(e)}`);
          return null;
        },
      );
    };

    // --- Stage 1: rules. ---
    const rule = await applyRules({
      privacy,
      pinned: def.route,
      input: req.input,
      promptTokens,
      config,
      online,
      deviceAvailable,
      ...(options.languageDetector ? { languageDetector: options.languageDetector } : {}),
      deviceLanguages,
    });
    const rulesMs = now() - start;

    if (privacy === 'device-only' && !(await deviceAvailable())) {
      throw new DownshiftError(
        'device-unavailable',
        `Task "${task}" is device-only and the on-device model is unavailable`,
      );
    }

    let side: Side;
    let reason: string;
    let mode: RouterMode | null = null;
    let triage: TriageOutcome | null = null;
    let decision: Decision | null = null;
    let bucket: string | null = null;
    let answer: Answer;
    let skipped: string | null = null;

    const finish = (
      res: ModelResponse,
      route: Route,
      executeMs: number,
      cascadeMs: number | null,
      checks: CheckReport | null,
      text?: string,
    ): Answer => {
      const out = text ?? finalText(res.text);
      const parsed = def.schema ? parseJsonLoose(out) : null;
      return {
        res,
        text: out,
        ...(parsed?.ok ? { json: parsed.value } : {}),
        route,
        executeMs,
        cascadeMs,
        checks,
        doneAt: now(),
      };
    };

    const deviceFacts = formatContext(deviceContext) ?? '';
    const cloudFacts = formatContext(req.context) ?? '';
    /** Runs the task's checks against the facts that side's model actually saw. */
    const verify = (text: string, side: Side = 'device'): CheckReport => {
      const parsed = def.schema ? parseJsonLoose(text) : null;
      return runChecks([...(def.schema ? [schemaValid(def.schema)] : []), ...(def.checks ?? [])], {
        text,
        ...(parsed?.ok ? { json: parsed.value } : {}),
        input: req.input,
        context: req.context,
        facts: side === 'device' ? deviceFacts : cloudFacts,
        task,
      });
    };
    /** Checks on a cloud answer are reported for visibility, never acted on. */
    const advisory = (res: ModelResponse): CheckReport => ({
      ...verify(finalText(res.text), 'cloud'),
      advisory: true,
    });

    const cascade = async (failed: string, deviceText: string | null) => {
      events.emit('cascade', { id, task, failed, deviceText });
      const cascadeStart = now();
      const res = await cloudCall(ctx, { ...cloudRequest, label: 'cascade' });
      reason = `cascade:${failed}`;
      return { res, cascadeMs: now() - cascadeStart };
    };

    /**
     * The cloud failed twice: answer on-device, explicitly, and say so. Uses the device
     * text we already have when there is one (a finished draft), else a device call.
     */
    const cloudFallback = async (error: unknown, execStart: number, existing: string | null) => {
      // The kill switch means "don't trust the device": fail rather than use it.
      if (privacy !== 'normal' || config.deviceKillSwitch || !(await deviceAvailable())) {
        throw error;
      }
      ctx.notes.push(`cloud failed, answered on-device: ${errorMessage(error)}`);
      let res: ModelResponse;
      if (existing) {
        res = { text: existing, servedBy: 'ON_DEVICE', latencyMs: 0 };
      } else {
        res = await deviceCall(ctx, deviceRequest);
      }
      const text = existing ?? finalText(res.text);
      const answer = finish(res, 'cloud->device', now() - execStart, null, verify(text), text);
      answer.cloudFallback = { error: errorMessage(error) };
      return answer;
    };

    /** Stages 4-5 for a settled side: execute, then verify device answers. */
    const execute = async (chosen: Side): Promise<Answer> => {
      const execStart = now();
      if (chosen === 'cloud') {
        try {
          const res = await cloudCall(ctx, cloudRequest);
          return finish(res, 'cloud', now() - execStart, null, advisory(res));
        } catch (e) {
          return cloudFallback(e, execStart, await draftDone);
        }
      }
      deviceInputTokens ??= tokensOf(deviceRequest);
      let res: ModelResponse;
      try {
        res = await deviceCall(ctx, deviceRequest);
      } catch (e) {
        if (privacy === 'device-only' || !online) throw e;
        invalidateDevice();
        const c = await cascade('device-error', null);
        return finish(c.res, 'device->cloud', now() - execStart, c.cascadeMs, null);
      }
      const executeMs = now() - execStart;
      if (res.servedBy !== 'ON_DEVICE') {
        // The adapter ignored allowFallback: false. Never accept that for private tasks.
        invalidateDevice();
        if (privacy === 'device-only') {
          throw new DownshiftError(
            'privacy-violation',
            `Device-only task "${task}" was served in the cloud; check the adapter's fallback setting`,
          );
        }
        return finish(res, 'device', executeMs, null, null);
      }
      const text = finalText(res.text);
      const checks = verify(text);
      // Device-only never leaves the device; offline can't reach the cloud.
      if (!checks.passed && privacy !== 'device-only' && online) {
        const c = await cascade(checks.failed[0]!.check, text);
        return finish(c.res, 'device->cloud', executeMs, c.cascadeMs, checks);
      }
      return finish(res, 'device', executeMs, null, checks, text);
    };

    const settleDecision = async (signals: TriageSignals | null) => {
      if (signals && def.skipIntents?.includes(signals.intent)) {
        // No answer needed: stay on the device side so nothing goes to the cloud.
        skipped = signals.intent;
        side = 'device';
        reason = `triage:skip=${signals.intent}`;
        events.emit('route', { id, task, side, reason });
        return;
      }
      bucket = bucketKey(task, signals);
      const learned = await statsFor(bucket, config);
      decision = decide(task, signals, learned.stats, config, weights, learned.key);
      side = decision.side;
      reason = decisionReason(decision, signals);
      events.emit('route', { id, task, side, reason });
    };

    /**
     * merged: one streamed device call returns { classification..., reply }. As soon as
     * the classification fields arrive, decide. Cloud: start the cloud call right away
     * and keep streaming Nano's reply as the draft. Device: finish, verify, maybe cascade.
     */
    const runMerged = async (): Promise<Answer> => {
      const mergedReq = buildMergedRequest(deviceRequest, intents);
      deviceInputTokens = tokensOf(mergedReq);
      const devStart = now();
      let settled = false;
      let cloud: Promise<ModelResponse> | null = null;
      let cloudStart = 0;
      let resolveDecided!: () => void;
      const decided = new Promise<void>((r) => (resolveDecided = r));

      const settle = async (
        signals: TriageSignals | null,
        raw: string | null,
        errors: string[],
        servedBy: ServedBy | null,
      ) => {
        settled = true; // callers check `settled` first, so this runs once
        const latencyMs = now() - devStart;
        triage = signals
          ? { valid: true, signals, raw: raw ?? '', latencyMs, servedBy: servedBy ?? 'ON_DEVICE' }
          : { valid: false, errors, raw, latencyMs, servedBy };
        await settleDecision(signals);
        if (side === 'cloud') {
          cloudStart = now();
          cloud = cloudCall(ctx, cloudRequest);
          cloud.catch(() => {}); // awaited below; avoid an unhandled rejection meanwhile
        }
        resolveDecided();
      };

      const device = deviceCall(ctx, mergedReq, async (acc) => {
        if (!settled) {
          const early = extractEarlySignals(acc, intents);
          if (early) await settle(early, null, [], null);
        }
        if (settled && side === 'cloud') {
          const partial = extractPartialReply(acc);
          if (partial) emitDraft(partial, false);
        }
      }).then(
        async (res) => {
          const parsed = parseMerged(res.text, intents);
          if (!settled) {
            await settle(
              parsed.ok ? parsed.signals : null,
              res.text,
              parsed.ok ? [] : parsed.errors,
              res.servedBy,
            );
          } else if (triage) {
            triage = { ...triage, raw: res.text, servedBy: res.servedBy } as TriageOutcome;
          }
          if (side === 'cloud') {
            const text = parsed.ok ? parsed.reply : extractPartialReply(res.text);
            if (text) emitDraft(text, true);
          }
          return { res, parsed, doneAt: now() };
        },
        async (e: unknown) => {
          invalidateDevice();
          if (!settled) await settle(null, null, [`error: ${errorMessage(e)}`], null);
          throw e;
        },
      );
      device.catch(() => {}); // on cloud routes nobody may await the draft

      await decided;

      // The device call may still be streaming its reply; nobody needs it.
      if (skipped as string | null)
        return finish(EMPTY_ANSWER, 'device', now() - devStart, null, null, '');

      if (side === 'cloud') {
        try {
          const res = await cloud!;
          return finish(res, 'cloud', now() - cloudStart, null, advisory(res));
        } catch (e) {
          // Nano's own reply from this same call is the explicit fallback answer.
          const out = await device.catch(() => null);
          const existing = out?.parsed.ok ? finalText(out.parsed.reply) : null;
          return cloudFallback(e, cloudStart, existing);
        }
      }

      // Device route: wait for the full reply, then verify.
      let out: Awaited<typeof device>;
      try {
        out = await device;
      } catch {
        const c = await cascade('device-error', null);
        return finish(c.res, 'device->cloud', now() - devStart, c.cascadeMs, null);
      }
      const executeMs = out.doneAt - devStart;
      if (!out.parsed.ok) {
        const checks = {
          passed: false,
          failed: [{ check: 'schema', detail: out.parsed.errors.join('; ') }],
        };
        const c = await cascade('schema', out.res.text);
        return finish(c.res, 'device->cloud', executeMs, c.cascadeMs, checks);
      }
      const text = finalText(out.parsed.reply);
      if (out.res.servedBy !== 'ON_DEVICE') {
        // The adapter ignored allowFallback: false; report where it really ran.
        invalidateDevice();
        return finish({ ...out.res, text }, 'device', executeMs, null, null, text);
      }
      const checks = verify(text);
      if (!checks.passed) {
        const c = await cascade(checks.failed[0]!.check, text);
        return finish(c.res, 'device->cloud', executeMs, c.cascadeMs, checks);
      }
      // Token counts for cost: what a cloud call for this reply would have used.
      const res: ModelResponse = { ...out.res, text };
      delete res.inputTokens;
      delete res.outputTokens;
      return finish(res, 'device', executeMs, null, checks, text);
    };

    if (rule) {
      // --- A rule settled the route. Hard pre-routes still get a device draft. ---
      side = rule.side;
      reason = rule.reason;
      events.emit('route', { id, task, side, reason });
      if (side === 'cloud' && rule.draft) startPlainDraft();
      answer = await execute(side);
    } else if ((req.mode ?? defaultMode) === 'two-call' || def.schema) {
      // --- two-call: triage, decide, then the answer call. ---
      mode = 'two-call';
      triage = await runTriage(ctx, req.input);
      deviceInputTokens = tokensOf(buildTriageRequest(req.input, intents));
      await settleDecision(triage.valid ? triage.signals : null);
      if (skipped as string | null) {
        answer = finish(EMPTY_ANSWER, 'device', 0, null, null, '');
      } else {
        if (side! === 'cloud') startPlainDraft();
        answer = await execute(side!);
      }
    } else {
      mode = 'merged';
      answer = await runMerged();
    }

    const estimated = answer.res.inputTokens === undefined || answer.res.outputTokens === undefined;
    const tokens = {
      // A device answer is priced as the cloud call it replaced (full context).
      input: answer.res.inputTokens ?? tokensOf(cloudRequest),
      output: answer.res.outputTokens ?? estimateTokens(answer.text),
      estimated,
    };
    const firstAt = draft.firstAt !== null ? Math.min(draft.firstAt, answer.doneAt) : answer.doneAt;

    const result: RunResult = {
      id,
      task,
      mode,
      text: answer.text,
      ...(answer.json !== undefined ? { json: answer.json } : {}),
      route: answer.route,
      reason: reason!,
      skipped,
      servedBy: answer.res.servedBy,
      latencyMs: now() - start,
      timings: {
        rulesMs,
        triageMs: (triage as TriageOutcome | null)?.latencyMs ?? null,
        firstTextMs: firstAt - start,
        executeMs: answer.executeMs,
        answerFirstTokenMs: answer.res.firstTokenMs ?? null,
        cascadeMs: answer.cascadeMs,
        deviceQueueMs: ctx.queueMs,
      },
      tokens,
      costAvoidedUsd: costAvoidedUsd(answer.res.servedBy === 'ON_DEVICE', tokens, config),
      deviceInputTokens,
      bucket,
      triage,
      decision,
      checks: answer.checks,
      draft: answer.route === 'device' || answer.route === 'device->cloud' ? null : draft.text,
      cloudFallback: answer.cloudFallback ?? null,
      notes: ctx.notes,
      spotCheck: null,
    };
    // Sample on-device answers for a cloud grade. Never private tasks, never offline.
    const sampled =
      online &&
      privacy === 'normal' &&
      !skipped &&
      bucket !== null &&
      answer.route === 'device' &&
      answer.res.servedBy === 'ON_DEVICE' &&
      config.spotCheckRate > 0 &&
      random() < config.spotCheckRate;
    if (sampled) result.spotCheck = 'queued';
    events.emit('result', result);
    if (sampled) {
      void spotCheck(
        { task: taskName, input: req.input, context: req.context, text: answer.text, bucket, id },
        false,
      );
    }
    return result;
  }

  return {
    run,
    on: (event, listener) => events.on(event, listener),
    off: (event, listener) => events.off(event, listener),
    warmUp,
    refreshDevice: () => {
      invalidateDevice();
      return deviceAvailable();
    },
    deviceStatus: () => deviceKnown,
    deviceBusy: () => queue.busy,
    stats: () => statsStore.all(),
    spotCheck: (req) => spotCheck(req, true),
  };
}
