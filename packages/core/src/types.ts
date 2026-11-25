/**
 * Core Downshift types. This package is pure TypeScript with zero runtime
 * dependencies: no Firebase, no React, no DOM APIs.
 */
import type { JsonSchema } from './schema';

/** Which side a request is sent to. */
export type Side = 'device' | 'cloud';

/** Where the underlying SDK reports the request actually ran (its `inferenceSource`). */
export type ServedBy = 'ON_DEVICE' | 'IN_CLOUD';

/** Where Downshift routed a request. `device->cloud` is a cascade. */
export type Route = 'device' | 'cloud' | 'device->cloud';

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
}

export interface ModelResponse {
  text: string;
  /** Where the call actually ran, from the SDK's inferenceSource. */
  servedBy: ServedBy;
  /** Token counts when the backend reports them (cloud). On-device usually doesn't. */
  inputTokens?: number;
  outputTokens?: number;
  latencyMs: number;
}

export interface ModelAdapter {
  run(side: Side, req: ModelRequest): Promise<ModelResponse>;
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
  /** Share of device answers graded in the background (milestone 5). */
  spotCheckRate: number;
  /** Bucket quality target used by learning. */
  targetPassRate: number;
  /** Inputs estimated above this many tokens go to the cloud. */
  maxDeviceInputTokens: number;
  /** USD per 1K tokens for the cloud model. 0 means unknown. */
  priceInputPer1k: number;
  priceOutputPer1k: number;
  /** Force everything to the cloud (privacy-pinned tasks excepted). */
  deviceKillSwitch: boolean;
  /** Show a device draft while a cloud reply is in flight (milestone 4). */
  instantDraft: boolean;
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
  schema?: JsonSchema;
  checks?: Check[];
  privacy?: Privacy;
  /** Pin every request for this task to one side. */
  route?: Side;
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
  needsReasoning: boolean;
  /** 0..1, the model's confidence in its own triage. */
  confidence: number;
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
    reasoning: number;
    sentiment: number;
    confidence: number;
    passRate: number;
  };
  thresholdSource: 'default' | 'override';
  learnedAdjustment: number;
}

// ---------------------------------------------------------------------------
// Result
// ---------------------------------------------------------------------------

export interface CheckReport {
  passed: boolean;
  failed: { check: string; detail: string }[];
}

export interface RunResult {
  task: string;
  text: string;
  /** Parsed JSON for tasks with a schema. */
  json?: unknown;
  route: Route;
  /** Short machine-readable reason, e.g. `rule:language=hi`, `triage:complexity=4`. */
  reason: string;
  /** Where the final answer actually ran. */
  servedBy: ServedBy;
  /** End-to-end wall time, including triage and any cascade. */
  latencyMs: number;
  timings: {
    rulesMs: number;
    triageMs: number | null;
    executeMs: number;
    cascadeMs: number | null;
  };
  /** Tokens of the final answer call. `estimated` when the backend didn't report them. */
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
}
