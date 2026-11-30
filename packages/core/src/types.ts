/**
 * Core Downshift types. This package is pure TypeScript with zero runtime
 * dependencies: no Firebase, no React, no DOM APIs.
 */
import type { JsonSchema } from './schema';

/** Which side a request is sent to. */
export type Side = 'device' | 'cloud';

/** Where the underlying SDK reports the request actually ran (its `inferenceSource`). */
export type ServedBy = 'ON_DEVICE' | 'IN_CLOUD';

/**
 * Where Downshift routed a request. `device->cloud` is a cascade (a device answer failed
 * a check). `cloud->device` is an explicit fallback: the cloud failed twice, so a device
 * answer was used. It is never counted as a cloud success.
 */
export type Route = 'device' | 'cloud' | 'device->cloud' | 'cloud->device';

// ---------------------------------------------------------------------------
// ModelAdapter
// ---------------------------------------------------------------------------

/**
 * One single-turn model call. On-device models are single-turn only, so there is
 * never any chat history: everything the model needs is in `system` and `prompt`.
 */
export interface ModelRequest {
  /** System instructions for this call. */
  system: string;
  /** The whole user turn (context + input), already formatted. */
  prompt: string;
  /** Optional JSON Schema for structured output. */
  schema?: JsonSchema;
  /**
   * When false, the adapter must not fall back to the other side
   * (device-only privacy). Defaults to true.
   */
  allowFallback?: boolean;
  /** What this call is for, for adapter logging. */
  label?: CallLabel;
}

export type CallLabel =
  | 'triage'
  | 'merged'
  | 'answer'
  | 'draft'
  | 'cascade'
  | 'warmup'
  | 'grade';

export interface ModelResponse {
  text: string;
  /** Where the call actually ran, from the SDK's inferenceSource. */
  servedBy: ServedBy;
  /** Token counts when the backend reports them (cloud). On-device usually doesn't. */
  inputTokens?: number;
  outputTokens?: number;
  latencyMs: number;
  /** Time to the first chunk of text, when the adapter can measure it. */
  firstTokenMs?: number;
}

/** A streamed model call. */
export interface ModelStream {
  /** Text chunks as they arrive. */
  chunks: AsyncIterable<string>;
  /** The aggregated response, once the stream ends. */
  response: Promise<ModelResponse>;
}

export interface ModelAdapter {
  run(side: Side, req: ModelRequest): Promise<ModelResponse>;
  /**
   * Optional streamed call. Downshift streams the on-device call so it can route before
   * the reply is finished. Without it (or if it throws), Downshift falls back to run().
   */
  stream?(side: Side, req: ModelRequest): Promise<ModelStream>;
  /**
   * Whether on-device inference can run right now. Downshift caches the answer and
   * calls this only on first use, on refresh, or after an on-device failure.
   */
  checkDevice(): Promise<boolean>;
}

// ---------------------------------------------------------------------------
// ConfigSource
// ---------------------------------------------------------------------------

export interface DownshiftConfig {
  /** Device route if score >= threshold. */
  thresholdDefault: number;
  /**
   * Starting thresholds keyed by `task`, `task:intent` or `task:intent:complexity`.
   * The most specific key wins.
   */
  thresholdOverrides: Record<string, number>;
  /** Share of on-device answers the cloud grades in the background (0..1). */
  spotCheckRate: number;
  /** Bucket quality target used by learning. */
  targetPassRate: number;
  /**
   * Grades a bucket needs before its own pass rate moves its threshold. Until then it
   * learns from its question type (`task:intent`).
   */
  learningMinSamples: number;
  /** Inputs estimated above this many tokens go to the cloud. */
  maxDeviceInputTokens: number;
  /** USD per 1K tokens for the cloud model. 0 means unknown. */
  priceInputPer1k: number;
  priceOutputPer1k: number;
  /** Force everything to the cloud (privacy-pinned tasks excepted). */
  deviceKillSwitch: boolean;
  /** Show a device draft while a cloud reply is in flight. */
  instantDraft: boolean;
  /** Pre-route to cloud when the input is longer than this many characters. 0 = off. */
  preRouteMaxChars: number;
  /** Pre-route to cloud when the input asks at least this many questions. 0 = off. */
  preRouteMaxQuestions: number;
  /** Pre-route to cloud when the input contains any of these (case-insensitive). */
  preRouteKeywords: string[];
}

/** Synchronous snapshot of the current config. Implementations refresh in the background. */
export interface ConfigSource {
  get(): DownshiftConfig;
}

// ---------------------------------------------------------------------------
// StatsStore
// ---------------------------------------------------------------------------

export interface BucketStats {
  /** Spot-checked device answers in this bucket. */
  n: number;
  /** How many of them passed. */
  passes: number;
  updatedAt: number;
}

export interface StatsStore {
  get(bucket: string): Promise<BucketStats | undefined>;
  put(bucket: string, stats: BucketStats): Promise<void>;
  all(): Promise<Record<string, BucketStats>>;
}

// ---------------------------------------------------------------------------
// LanguageDetector
// ---------------------------------------------------------------------------

export interface LanguageDetector {
  /** BCP-47 language code of `text`, or undefined when unsure. */
  detect(text: string): Promise<string | undefined>;
}

// ---------------------------------------------------------------------------
// Tasks and checks
// ---------------------------------------------------------------------------

export type Privacy = 'normal' | 'device-only';

export interface CheckInput {
  /** The model's answer text. */
  text: string;
  /** Parsed JSON when the task has a schema and the text parsed. */
  json?: unknown;
  /** The user input passed to ds.run(). */
  input: string;
  /** The context passed to ds.run(). */
  context?: unknown;
  /**
   * The facts the model actually saw, as text: the device context for device answers,
   * the full context for cloud answers. Grounding checks compare against this.
   */
  facts?: string;
  task: string;
}

export type CheckResult = { ok: true } | { ok: false; detail: string };

export interface Check {
  /** Short machine-readable name, used in reasons like `cascade:required-facts`. */
  name: string;
  run(input: CheckInput): CheckResult;
}

export interface TaskDefinition {
  /** Defaults to the key in `tasks`. */
  name?: string;
  system: string;
  /**
   * Shorter system prompt for on-device calls (merged, triage-mode answers and drafts).
   * Every token is prefilled on each device call, so keep it to the essentials and put
   * the fuller guidance in `system`, which cloud calls use. Defaults to `system`.
   */
  deviceSystem?: string;
  schema?: JsonSchema;
  checks?: Check[];
  privacy?: Privacy;
  /** Pin every request for this task to one side. */
  route?: Side;
  /**
   * Shrinks the context for on-device calls, e.g. a local retriever that keeps only the
   * facts the message needs. On-device prefill time grows with prompt length, so this is
   * the main lever on device latency. Cloud calls always get the full context. If it
   * throws, the full context is used.
   */
  deviceContext?: (input: string, context: unknown) => unknown;
  /** Deterministic formatting applied to every answer and draft, e.g. list layout. */
  format?: (text: string) => string;
  /**
   * Intents that need no answer, e.g. spam. When classification returns one, the run
   * stops there: no cloud call, no cascade, and the result has empty text and `skipped`
   * set to the intent. Rules still run first, so a rule-routed message is answered.
   */
  skipIntents?: readonly string[];
}

// ---------------------------------------------------------------------------
// Triage and decision
// ---------------------------------------------------------------------------

export type Sentiment = 'positive' | 'neutral' | 'negative';

export interface TriageSignals {
  intent: string;
  /** 1 (trivial) .. 5 (hard). */
  complexity: number;
  sentiment: Sentiment;
}

export type TriageOutcome =
  | { valid: true; signals: TriageSignals; raw: string; latencyMs: number; servedBy: ServedBy }
  | {
      valid: false;
      errors: string[];
      raw: string | null;
      latencyMs: number;
      servedBy: ServedBy | null;
    };

export interface Decision {
  side: Side;
  score: number;
  threshold: number;
  bucket: string;
  /** Each factor's 0..1 value before weighting. */
  factors: {
    complexity: number;
    sentiment: number;
    passRate: number;
  };
  thresholdSource: 'default' | 'override';
  learnedAdjustment: number;
  /** The stats the decision learned from: `bucket`, or its `task:intent` parent. */
  statsBucket: string;
}

// ---------------------------------------------------------------------------
// Spot-checks
// ---------------------------------------------------------------------------

/** The cloud grader's verdict on one on-device answer. */
export interface Grade {
  /** 1..5; 4+ is sendable. */
  score: number;
  correct: boolean;
  complete: boolean;
  onPolicy: boolean;
  tone: boolean;
  /** The main problem in a short sentence, or empty. */
  issue: string;
}

export interface SpotCheckOutcome {
  /** The run that produced the answer, when known. */
  id: number | null;
  task: string;
  bucket: string | null;
  grade: Grade | null;
  /** null when grading failed. */
  passed: boolean | null;
  error: string | null;
  /** Requested by the app (`ds.spotCheck`) rather than sampled. */
  manual: boolean;
  /** Stats of the question type (`task:intent`) after this grade. */
  typeStats: BucketStats | null;
  /** The bucket's effective threshold before and after this grade. */
  threshold: { before: number; after: number } | null;
  latencyMs: number;
}

// ---------------------------------------------------------------------------
// Result
// ---------------------------------------------------------------------------

export interface CheckReport {
  passed: boolean;
  failed: { check: string; detail: string }[];
  /**
   * True for checks run on a cloud answer: reported for visibility (and evaluation),
   * never acted on, since there is nothing to escalate to.
   */
  advisory?: boolean;
}

/** How the device side classifies: one merged call, or triage then reply. */
export type RouterMode = 'merged' | 'two-call';

export interface RunResult {
  /** Matches the `id` on this request's events (route, draft, cascade). */
  id: number;
  task: string;
  /** Classification mode used. null when a rule settled the route. */
  mode: RouterMode | null;
  text: string;
  /** Parsed JSON for tasks with a schema. */
  json?: unknown;
  route: Route;
  /** Short machine-readable reason, e.g. `rule:language=hi`, `triage:complexity=4`. */
  reason: string;
  /** The intent when the task's `skipIntents` stopped the run (text is empty), else null. */
  skipped: string | null;
  /** 'queued' when this answer was sampled for a cloud spot-check (a `spotcheck` event follows). */
  spotCheck: 'queued' | null;
  /** Where the final answer actually ran. */
  servedBy: ServedBy;
  /** End-to-end wall time, including triage and any cascade. */
  latencyMs: number;
  timings: {
    rulesMs: number;
    /**
     * Time to a routing decision from the classifying call. two-call: the triage call.
     * merged: from the start of the device call until its early fields were read.
     */
    triageMs: number | null;
    /** From the start of run() to the first visible text (draft or answer). */
    firstTextMs: number;
    /** Duration of the call that produced the final answer. */
    executeMs: number;
    /** Time to first token of the final answer call, when measured. */
    answerFirstTokenMs: number | null;
    cascadeMs: number | null;
    /** Time spent waiting for the on-device model, which runs one call at a time. */
    deviceQueueMs: number;
  };
  /**
   * Estimated input tokens of the main on-device call (merged, triage, or device answer),
   * system prompt included. null when no device call decided or answered.
   */
  deviceInputTokens: number | null;
  /**
   * Tokens of the final answer call, or of the cloud call a device answer replaced (what
   * the cost estimate is based on). `estimated` when the backend didn't report them.
   */
  tokens: { input: number; output: number; estimated: boolean };
  /**
   * USD the cloud would have charged for this answer, when it was served on-device.
   * 0 for cloud-served answers. null when prices are unknown (configured as 0).
   */
  costAvoidedUsd: number | null;
  bucket: string | null;
  triage: TriageOutcome | null;
  decision: Decision | null;
  /** Check results for the device answer, when one was verified. */
  checks: CheckReport | null;
  /** The on-device draft shown while a cloud answer was in flight, if any. */
  draft: string | null;
  /** Set when the cloud failed (after one retry) and a device answer was used instead. */
  cloudFallback: { error: string } | null;
  /** Diagnostics: retries, skipped drafts, dropped draft sentences. */
  notes: string[];
}
