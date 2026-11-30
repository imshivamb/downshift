import {
  getGenerativeModel,
  InferenceMode,
  InferenceSource,
  ThinkingLevel,
  type AI,
  type EnhancedGenerateContentResponse,
  type GenerateContentRequest,
  type GenerativeModel,
  type HybridParams,
  type LanguageModelCreateOptions,
  type ThinkingConfig,
  type UsageMetadata,
} from 'firebase/ai';
import { getToken, type AppCheck } from 'firebase/app-check';
import type {
  ModelAdapter,
  ModelRequest,
  ModelResponse,
  ModelStream,
  ServedBy,
  Side,
} from '@imshivamb/downshift';
import { checkDeviceAvailability, DEVICE_CREATE_OPTIONS, type DeviceAvailability } from './device';

export interface FirebaseAdapterOptions {
  /**
   * Cloud model name, read on every call so Remote Config changes apply without a reload.
   * Empty means the Firebase SDK's own hybrid default. Downshift never hardcodes one.
   */
  cloudModel?: () => string;
  /**
   * Model for spot-check grading calls (label 'grade'), read on every call. Empty uses
   * the cloud model.
   */
  graderModel?: () => string;
  /**
   * Cloud thinking setting, read on every call: '' (model default), 'minimal', 'low',
   * 'medium', 'high', 'off' or a token budget like '512'. Not every model accepts every
   * value (Gemini 3 models reject 'off'). A rejected value is dropped for that model:
   * see validateThinking() and the per-call retry.
   */
  cloudThinking?: () => string;
  /**
   * Hedging for cloud tail latency: if a cloud stream makes no progress for this many ms
   * after its first text, start one duplicate request and keep whichever finishes first.
   * 0 disables. Read on every call.
   */
  cloudHedgeMs?: () => number;
  /**
   * First-chunk hedging for server/queue latency: if a cloud call hasn't streamed anything
   * within this many ms, start one duplicate and keep whichever starts streaming first.
   * 0 disables. Read on every call.
   */
  cloudHedgeTtftMs?: () => number;
  /** On-device session options. Default: English text in and out. */
  deviceCreateOptions?: LanguageModelCreateOptions;
  /** Log per-call timings to the console. Default true. */
  logTimings?: boolean;
  /**
   * When given, each cloud call first gets the App Check token itself and times it. The
   * token is cached, so this also prefetches it for the SDK's own lookup.
   */
  appCheck?: AppCheck;
  /**
   * Ask Chrome not to add the JSON schema to Nano's prompt (Prompt API
   * `omitResponseConstraintInput`). The schema still constrains the output; the prompt
   * must describe the format instead. Saves prefill tokens. Default true.
   */
  omitSchemaFromDevicePrompt?: boolean;
}

/** One model call, for diagnostics. Times are ms from the start of the call. */
export interface CallLog {
  id: number;
  at: number;
  side: Side;
  /** The call's purpose (from ModelRequest.label), 'probe', or 'unlabeled'. */
  label: string;
  servedBy: ServedBy | null;
  streamed: boolean;
  /** Cloud model name, or 'sdk-default'. */
  model: string;
  /** Thinking setting sent ('' = model default; 'rejected:x' = x was dropped). */
  thinking: string;
  appCheckMs: number | null;
  /** When the SDK returned the stream (first chunk received). */
  firstChunkMs: number | null;
  /** First chunk that carried text. */
  firstTextMs: number | null;
  lastChunkMs: number | null;
  totalMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  thoughtTokens: number | null;
  /** For a hedged request: the id of the call it duplicates. */
  hedgeOf: number | null;
  /** For a hedged pair: which one was used. */
  outcome: 'won' | 'lost' | null;
  error: string | null;
}

export interface ThinkingCheck {
  model: string;
  setting: string;
  /** true = accepted (or nothing to check); false = rejected and disabled for this model. */
  ok: boolean;
  error?: string;
}

export interface FirebaseModelAdapter extends ModelAdapter {
  /**
   * Streamed call. Consume `chunks` fully before awaiting `response`: token counts arrive
   * on the last chunk (the SDK's aggregated response drops them).
   */
  stream(side: Side, req: ModelRequest): Promise<ModelStream>;
  /** The most recent calls, newest first (up to 100). */
  callLog(): CallLog[];
  /** Called whenever a call log entry is added or updated. */
  onCall(listener: (entry: CallLog) => void): () => void;
  /**
   * Sends one tiny cloud request with the current thinking setting. If the model rejects
   * it, the setting is disabled for that model so real requests never pay the failure.
   */
  validateThinking(): Promise<ThinkingCheck>;
  /** Marks a thinking setting as rejected for the current model (e.g. from a cached check). */
  setThinkingRejected(setting: string): void;
  /** Starts (or attaches to) the Gemini Nano download. Call from a user gesture. */
  initializeDeviceModel(onProgress?: (progress: number) => void): Promise<void>;
  /** Raw Prompt API availability, for onboarding UI. */
  deviceAvailability(): Promise<DeviceAvailability>;
}

const toServedBy = (source: string | undefined): ServedBy =>
  source === InferenceSource.ON_DEVICE ? 'ON_DEVICE' : 'IN_CLOUD';

/**
 * Downshift handles fallback itself, so it sends allowFallback: false and gets the ONLY_*
 * modes: a failure surfaces as an error instead of the SDK quietly switching sides.
 */
function modeFor(side: Side, allowFallback: boolean): InferenceMode {
  if (side === 'device') {
    return allowFallback ? InferenceMode.PREFER_ON_DEVICE : InferenceMode.ONLY_ON_DEVICE;
  }
  return allowFallback ? InferenceMode.PREFER_IN_CLOUD : InferenceMode.ONLY_IN_CLOUD;
}

const LEVELS: Record<string, ThinkingConfig> = {
  off: { thinkingBudget: 0 },
  minimal: { thinkingLevel: ThinkingLevel.MINIMAL },
  low: { thinkingLevel: ThinkingLevel.LOW },
  medium: { thinkingLevel: ThinkingLevel.MEDIUM },
  high: { thinkingLevel: ThinkingLevel.HIGH },
};

/** Parses the thinking setting. Unknown values mean "model default". */
export function parseThinking(value: string): ThinkingConfig | undefined {
  const v = value.trim().toLowerCase();
  if (LEVELS[v]) return LEVELS[v];
  if (/^-?\d+$/.test(v)) return { thinkingBudget: Number(v) };
  return undefined;
}

/** Whether an API error is about the thinking config (so dropping it may fix the call). */
export const isThinkingError = (e: unknown) =>
  /thinking|thought/i.test(e instanceof Error ? e.message : String(e));

const safeText = (r: EnhancedGenerateContentResponse) => {
  try {
    return r.text();
  } catch {
    return '';
  }
};

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface OpenedStream extends ModelStream {
  entry: CallLog;
  abort: () => void;
}

interface OpenOptions {
  hedgeOf?: number | null;
  /** Owned by the caller, so a still-opening request can be cancelled. */
  controller?: AbortController;
  /** Receives the call-log entry as soon as it exists, before the first chunk. */
  onEntry?: (entry: CallLog) => void;
}

/**
 * ModelAdapter over Firebase AI Logic hybrid inference.
 *
 * The SDK ignores `systemInstruction` and per-request generationConfig on-device, so the
 * system prompt goes into the Prompt API session as an `initialPrompts` system message and
 * the schema into `responseConstraint`. Those are per model instance, so instances are
 * cached by (mode, cloud model, system, schema). In the cloud, system, schema and thinking
 * are sent per request.
 */
export function createFirebaseAdapter(
  ai: AI,
  opts: FirebaseAdapterOptions = {},
): FirebaseModelAdapter {
  const createOptions = opts.deviceCreateOptions ?? DEVICE_CREATE_OPTIONS;
  const cloudModelName = opts.cloudModel ?? (() => '');
  const graderModelName = opts.graderModel ?? (() => '');
  /** The cloud model a request runs on: the grader model for spot-checks. */
  const modelNameFor = (req: ModelRequest) =>
    req.label === 'grade' ? graderModelName() || cloudModelName() : cloudModelName();
  const cloudThinking = opts.cloudThinking ?? (() => '');
  const cloudHedgeMs = opts.cloudHedgeMs ?? (() => 0);
  const cloudHedgeTtftMs = opts.cloudHedgeTtftMs ?? (() => 0);
  const logTimings = opts.logTimings ?? true;
  const omitSchema = opts.omitSchemaFromDevicePrompt ?? true;
  const cache = new Map<string, GenerativeModel>();
  /** `${model}|${setting}` pairs the model rejected. */
  const rejectedThinking = new Set<string>();

  // --- Call log ---
  const log: CallLog[] = [];
  const listeners = new Set<(entry: CallLog) => void>();
  let nextCallId = 1;
  const touch = (entry: CallLog) => listeners.forEach((l) => l(entry));
  const newEntry = (
    side: Side,
    label: string,
    streamed: boolean,
    modelName = cloudModelName(),
  ): CallLog => {
    const entry: CallLog = {
      id: nextCallId++,
      at: Date.now(),
      side,
      label,
      servedBy: null,
      streamed,
      model: modelName || 'sdk-default',
      thinking: '',
      appCheckMs: null,
      firstChunkMs: null,
      firstTextMs: null,
      lastChunkMs: null,
      totalMs: null,
      inputTokens: null,
      outputTokens: null,
      thoughtTokens: null,
      hedgeOf: null,
      outcome: null,
      error: null,
    };
    log.unshift(entry);
    log.length = Math.min(log.length, 100);
    touch(entry);
    return entry;
  };
  const fail = (entry: CallLog, e: unknown, start: number) => {
    entry.error = errorText(e);
    entry.totalMs ??= performance.now() - start;
    touch(entry);
  };

  function modelFor(
    mode: InferenceMode,
    system: string,
    schema: object | undefined,
    cloudModel = cloudModelName(),
  ) {
    const key = JSON.stringify([mode, cloudModel, system, schema ?? null]);
    let model = cache.get(key);
    if (!model) {
      const params: HybridParams = {
        mode,
        onDeviceParams: {
          createOptions: {
            ...createOptions,
            ...(system
              ? { initialPrompts: [{ role: 'system', content: [{ type: 'text', value: system }] }] }
              : {}),
          },
          ...(schema
            ? {
                promptOptions: {
                  responseConstraint: schema,
                  // Chrome Prompt API option; the SDK passes promptOptions through as-is.
                  ...(omitSchema ? { omitResponseConstraintInput: true } : {}),
                } as { responseConstraint: object },
              }
            : {}),
        },
      };
      // inCloudParams without a model throws NO_MODEL, so omit it to get the SDK default.
      if (cloudModel) params.inCloudParams = { model: cloudModel };
      model = getGenerativeModel(ai, params);
      cache.set(key, model);
    }
    return model;
  }

  function buildRequest(req: ModelRequest, thinking: ThinkingConfig | undefined) {
    const request: GenerateContentRequest = {
      contents: [{ role: 'user', parts: [{ type: 'text', text: req.prompt }] }],
    };
    if (req.system) request.systemInstruction = req.system;
    if (req.schema || thinking) {
      request.generationConfig = {
        ...(req.schema
          ? {
              responseMimeType: 'application/json',
              responseJsonSchema: req.schema as unknown as Record<string, unknown>,
            }
          : {}),
        ...(thinking ? { thinkingConfig: thinking } : {}),
      };
    }
    return request;
  }

  /** Calls `fn` with the thinking config; retries once without it if the model rejects it. */
  async function withThinking<R>(
    entry: CallLog,
    fn: (thinking: ThinkingConfig | undefined) => Promise<R>,
    modelName = cloudModelName(),
  ) {
    const setting = cloudThinking();
    const key = `${modelName}|${setting}`;
    const rejected = rejectedThinking.has(key);
    const thinking = rejected ? undefined : parseThinking(setting);
    entry.thinking = rejected ? `rejected:${setting}` : thinking ? setting : '';
    try {
      return await fn(thinking);
    } catch (e) {
      if (!thinking || !isThinkingError(e)) throw e;
      rejectedThinking.add(key);
      entry.thinking = `rejected:${setting}`;
      console.warn(
        `[downshift] cloud model rejected thinking "${setting}"; using the model default`,
        e,
      );
      return fn(undefined);
    }
  }

  const toResponse = (
    entry: CallLog,
    r: EnhancedGenerateContentResponse,
    usage: UsageMetadata | undefined,
    start: number,
    firstTokenMs: number | undefined,
  ): ModelResponse => {
    const latencyMs = performance.now() - start;
    const servedBy = toServedBy(r.inferenceSource);
    entry.servedBy = servedBy;
    entry.totalMs = latencyMs;
    entry.inputTokens = usage?.promptTokenCount ?? null;
    entry.outputTokens = usage?.candidatesTokenCount ?? null;
    entry.thoughtTokens = usage ? (usage.thoughtsTokenCount ?? 0) : null;
    touch(entry);
    if (logTimings) {
      const ms = (v: number | null | undefined) => (v == null ? 'n/a' : `${Math.round(v)} ms`);
      console.debug(
        `[downshift] #${entry.id} ${entry.side}/${entry.label} served ${servedBy}: ` +
          `appCheck ${ms(entry.appCheckMs)}, first chunk ${ms(entry.firstChunkMs)}, ` +
          `first text ${ms(firstTokenMs)}, total ${ms(latencyMs)}, thinking "${entry.thinking}", ` +
          `tokens in/out/thought ${entry.inputTokens ?? '-'}/${entry.outputTokens ?? '-'}/${entry.thoughtTokens ?? '-'}`,
      );
    }
    return {
      text: safeText(r),
      servedBy,
      latencyMs,
      ...(firstTokenMs !== undefined ? { firstTokenMs } : {}),
      ...(usage?.promptTokenCount !== undefined ? { inputTokens: usage.promptTokenCount } : {}),
      ...(usage?.candidatesTokenCount !== undefined
        ? { outputTokens: usage.candidatesTokenCount }
        : {}),
    };
  };

  /** Gets (and so prefetches) the App Check token before a cloud call, and times it. */
  async function timeAppCheck(entry: CallLog) {
    if (!opts.appCheck) return;
    const t = performance.now();
    try {
      await getToken(opts.appCheck);
    } catch {
      // the SDK's own call will surface App Check errors
    }
    entry.appCheckMs = performance.now() - t;
  }

  async function openStream(
    side: Side,
    req: ModelRequest,
    { hedgeOf = null, controller = new AbortController(), onEntry }: OpenOptions = {},
  ): Promise<OpenedStream> {
    const modelName = modelNameFor(req);
    const model = modelFor(
      modeFor(side, req.allowFallback ?? true),
      req.system,
      req.schema,
      modelName,
    );
    const entry = newEntry(side, req.label ?? 'unlabeled', true, modelName);
    entry.hedgeOf = hedgeOf;
    onEntry?.(entry);
    const start = performance.now();
    const elapsed = () => performance.now() - start;
    let result;
    try {
      if (side === 'cloud') await timeAppCheck(entry);
      result = await withThinking(
        entry,
        (t) => model.generateContentStream(buildRequest(req, t), { signal: controller.signal }),
        modelName,
      );
    } catch (e) {
      fail(entry, e, start);
      throw e;
    }
    // generateContentStream resolves once the first chunk has arrived.
    entry.firstChunkMs = elapsed();
    let firstText: number | undefined;
    let usage: UsageMetadata | undefined;
    let chunksDone!: () => void;
    const drained = new Promise<void>((r) => (chunksDone = r));
    const sdkStream = result.stream;
    async function* chunks() {
      try {
        for await (const chunk of sdkStream) {
          entry.lastChunkMs = elapsed();
          usage = chunk.usageMetadata ?? usage; // arrives on the last chunk
          const text = safeText(chunk);
          if (text) {
            if (firstText === undefined) {
              firstText = elapsed();
              entry.firstTextMs = firstText;
            }
            yield text;
          }
        }
      } finally {
        chunksDone();
        touch(entry);
      }
    }
    const response = Promise.all([result.response, drained]).then(
      ([r]) => toResponse(entry, r, usage, start, firstText ?? entry.firstChunkMs ?? undefined),
      (e: unknown) => {
        fail(entry, e, start);
        throw e;
      },
    );
    response.catch(() => {});
    return { chunks: chunks(), response, entry, abort: () => controller.abort() };
  }

  async function drain(s: OpenedStream, onText?: () => void): Promise<ModelResponse> {
    for await (const _ of s.chunks) onText?.();
    return s.response;
  }

  /**
   * A cloud call, streamed so timings are measured, with at most one hedged duplicate:
   *
   * - first-chunk hedge: no first chunk within `cloudHedgeTtftMs` -> start a duplicate;
   *   whichever starts streaming first is kept and the other is cancelled.
   * - stall hedge: the kept stream makes no progress for `cloudHedgeMs` after its first
   *   text -> start a duplicate; whichever finishes first is kept.
   *
   * The call fails only when every attempt has failed.
   */
  function cloudRun(req: ModelRequest): Promise<ModelResponse> {
    const stallMs = cloudHedgeMs();
    const ttftMs = cloudHedgeTtftMs();

    type Status = 'opening' | 'streaming' | 'failed' | 'lost';
    interface Attempt {
      controller: AbortController;
      entry: CallLog | null;
      status: Status;
    }

    return new Promise<ModelResponse>((resolve, reject) => {
      const attempts: Attempt[] = [];
      let done = false;
      let hedged = false;
      let firstError: unknown = null;
      let ttftTimer: ReturnType<typeof setTimeout> | undefined;
      let stallTimer: ReturnType<typeof setTimeout> | undefined;
      const clearTimers = () => {
        clearTimeout(ttftTimer);
        clearTimeout(stallTimer);
      };

      const lose = (a: Attempt) => {
        a.status = 'lost';
        if (a.entry) {
          a.entry.outcome = 'lost';
          touch(a.entry);
        }
        a.controller.abort();
      };
      const finish = (res: ModelResponse, winner: Attempt) => {
        if (done) return;
        done = true;
        clearTimers();
        if (hedged && winner.entry) {
          winner.entry.outcome = 'won';
          touch(winner.entry);
        }
        for (const a of attempts) if (a !== winner && a.status !== 'failed') lose(a);
        resolve(res);
      };
      const failed = (a: Attempt, e: unknown) => {
        if (a.status === 'lost') return; // cancelled on purpose
        a.status = 'failed';
        firstError ??= e;
        if (done) return;
        // Settle only when nothing is still running and no hedge can start any more.
        const live = attempts.some((x) => x.status === 'opening' || x.status === 'streaming');
        if (!live) {
          done = true;
          clearTimers();
          reject(firstError);
        }
      };
      const armStall = () => {
        clearTimeout(stallTimer);
        if (!hedged && stallMs > 0) stallTimer = setTimeout(() => launch('stall'), stallMs);
      };

      const launch = (why: 'primary' | 'ttft' | 'stall') => {
        if (done) return;
        if (why !== 'primary') {
          if (hedged) return;
          hedged = true;
        }
        const a: Attempt = { controller: new AbortController(), entry: null, status: 'opening' };
        attempts.push(a);
        const primaryId = attempts[0]!.entry?.id ?? null;
        openStream('cloud', req, {
          hedgeOf: why === 'primary' ? null : primaryId,
          controller: a.controller,
          onEntry: (e) => (a.entry = e),
        }).then(
          (s) => {
            if (done || a.status === 'lost') return lose(a);
            // First-chunk race: the first attempt to start streaming wins it.
            const rivalStreaming = attempts.some((x) => x !== a && x.status === 'streaming');
            if (why !== 'stall' && rivalStreaming) return lose(a);
            a.status = 'streaming';
            clearTimeout(ttftTimer);
            if (why !== 'stall') {
              for (const x of attempts) if (x !== a && x.status === 'opening') lose(x);
            }
            drain(s, why === 'stall' ? undefined : armStall).then(
              (res) => finish(res, a),
              (e: unknown) => failed(a, e),
            );
          },
          (e: unknown) => failed(a, e),
        );
      };

      launch('primary');
      if (ttftMs > 0) {
        ttftTimer = setTimeout(() => {
          if (!attempts.some((x) => x.status === 'streaming')) launch('ttft');
        }, ttftMs);
      }
    });
  }

  return {
    async run(side: Side, req: ModelRequest): Promise<ModelResponse> {
      if (side === 'cloud') return cloudRun(req);
      const model = modelFor(modeFor(side, req.allowFallback ?? true), req.system, req.schema);
      const entry = newEntry(side, req.label ?? 'unlabeled', false);
      const start = performance.now();
      try {
        const { response } = await withThinking(entry, (t) =>
          model.generateContent(buildRequest(req, t)),
        );
        return toResponse(entry, response, response.usageMetadata, start, undefined);
      } catch (e) {
        fail(entry, e, start);
        throw e;
      }
    },

    async stream(side: Side, req: ModelRequest): Promise<ModelStream> {
      const s = await openStream(side, req);
      return { chunks: s.chunks, response: s.response };
    },

    callLog: () => [...log],

    onCall(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    setThinkingRejected(setting: string) {
      rejectedThinking.add(`${cloudModelName()}|${setting}`);
    },

    async validateThinking(): Promise<ThinkingCheck> {
      const setting = cloudThinking();
      const model = cloudModelName() || 'sdk-default';
      const thinking = parseThinking(setting);
      if (!thinking) return { model, setting, ok: true };
      const key = `${cloudModelName()}|${setting}`;
      const entry = newEntry('cloud', 'probe', false);
      entry.thinking = setting;
      const start = performance.now();
      try {
        const { response } = await modelFor(
          InferenceMode.ONLY_IN_CLOUD,
          '',
          undefined,
        ).generateContent({
          contents: [{ role: 'user', parts: [{ type: 'text', text: 'Reply with OK.' }] }],
          generationConfig: { thinkingConfig: thinking, maxOutputTokens: 16 },
        });
        toResponse(entry, response, response.usageMetadata, start, undefined);
        return { model, setting, ok: true };
      } catch (e) {
        fail(entry, e, start);
        if (!isThinkingError(e)) return { model, setting, ok: true, error: errorText(e) };
        rejectedThinking.add(key);
        entry.thinking = `rejected:${setting}`;
        touch(entry);
        console.warn(`[downshift] ${model} rejects thinking "${setting}"; using the model default`);
        return { model, setting, ok: false, error: errorText(e) };
      }
    },

    async checkDevice() {
      return (await checkDeviceAvailability(createOptions)) === 'available';
    },

    deviceAvailability: () => checkDeviceAvailability(createOptions),

    initializeDeviceModel(onProgress) {
      return modelFor(InferenceMode.PREFER_ON_DEVICE, '', undefined).initializeDeviceModel(
        onProgress,
      );
    },
  };
}
