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
  const cloudThinking = opts.cloudThinking ?? (() => '');
  const cloudHedgeMs = opts.cloudHedgeMs ?? (() => 0);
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
  const newEntry = (side: Side, label: string, streamed: boolean): CallLog => {
    const entry: CallLog = {
      id: nextCallId++,
      at: Date.now(),
      side,
      label,
      servedBy: null,
      streamed,
      model: cloudModelName() || 'sdk-default',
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

  function modelFor(mode: InferenceMode, system: string, schema: object | undefined) {
    const cloudModel = cloudModelName();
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
  ) {
    const setting = cloudThinking();
    const key = `${cloudModelName()}|${setting}`;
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
    hedgeOf: number | null = null,
  ): Promise<OpenedStream> {
    const model = modelFor(modeFor(side, req.allowFallback ?? true), req.system, req.schema);
    const entry = newEntry(side, req.label ?? 'unlabeled', true);
    entry.hedgeOf = hedgeOf;
    const controller = new AbortController();
    const start = performance.now();
    const elapsed = () => performance.now() - start;
    let result;
    try {
      if (side === 'cloud') await timeAppCheck(entry);
      result = await withThinking(entry, (t) =>
        model.generateContentStream(buildRequest(req, t), { signal: controller.signal }),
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
   * A cloud call, streamed so timings are measured. If the stream stalls for hedgeMs
   * after its first text, one duplicate request starts; the first to finish wins and
   * the other is aborted. A failed primary waits for a running hedge.
   */
  async function cloudRun(req: ModelRequest): Promise<ModelResponse> {
    const hedgeMs = cloudHedgeMs();
    const primary = await openStream('cloud', req);
    if (!(hedgeMs > 0)) return drain(primary);

    return new Promise<ModelResponse>((resolve, reject) => {
      let done = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let hedge: OpenedStream | null = null;
      let hedgeStarted = false;
      let hedgeFailed = false;
      let primaryError: unknown = null;

      const win = (res: ModelResponse, winner: OpenedStream) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (hedge) {
          const loser = winner === primary ? hedge : primary;
          winner.entry.outcome = 'won';
          loser.entry.outcome = 'lost';
          touch(winner.entry);
          touch(loser.entry);
          loser.abort();
        }
        resolve(res);
      };
      const giveUp = (e: unknown) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(e);
      };
      const startHedge = () => {
        if (done || hedgeStarted) return;
        hedgeStarted = true;
        openStream('cloud', req, primary.entry.id).then(
          (h) => {
            hedge = h;
            if (done) {
              h.entry.outcome = 'lost';
              return h.abort();
            }
            drain(h).then(
              (res) => win(res, h),
              () => {
                hedgeFailed = true;
                if (primaryError) giveUp(primaryError);
              },
            );
          },
          () => {
            hedgeFailed = true;
            if (primaryError) giveUp(primaryError);
          },
        );
      };
      const arm = () => {
        clearTimeout(timer);
        if (!hedgeStarted) timer = setTimeout(startHedge, hedgeMs);
      };

      drain(primary, arm).then(
        (res) => win(res, primary),
        (e: unknown) => {
          primaryError = e;
          clearTimeout(timer);
          if (!hedgeStarted || hedgeFailed) giveUp(e);
        },
      );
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
