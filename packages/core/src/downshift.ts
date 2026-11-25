import { MemoryStatsStore } from './stats';
import { staticConfig } from './config';
import { costAvoidedUsd } from './cost';
import { bucketKey, decide, decisionReason, DEFAULT_WEIGHTS, type DecideWeights } from './decide';
import { Emitter, type DownshiftEvents, type Listener } from './emitter';
import { cleanText, formatPrompt } from './prompt';
import { applyRules } from './rules';
import { parseJsonLoose } from './schema';
import { runChecks, schemaValid } from './checks';
import { estimateTokens } from './tokens';
import { buildTriageRequest, DEFAULT_INTENTS, parseTriage } from './triage';
import type {
  BucketStats,
  CheckReport,
  ConfigSource,
  Decision,
  LanguageDetector,
  ModelAdapter,
  ModelRequest,
  ModelResponse,
  Route,
  RunResult,
  Side,
  StatsStore,
  TaskDefinition,
  TriageOutcome,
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
  /** Intents triage can return. */
  intents?: readonly string[];
  weights?: Partial<DecideWeights>;
  /** Default: always online. Apps pass () => navigator.onLine. */
  isOnline?: () => boolean;
  /** Clock in ms. Default performance.now. */
  now?: () => number;
}

export interface RunRequest {
  input: string;
  context?: unknown;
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

export interface Downshift<T extends Record<string, TaskDefinition>> {
  run(task: keyof T & string, req: RunRequest): Promise<RunResult>;
  on<K extends keyof DownshiftEvents>(event: K, listener: Listener<DownshiftEvents[K]>): () => void;
  off<K extends keyof DownshiftEvents>(event: K, listener: Listener<DownshiftEvents[K]>): void;
  /** Re-checks on-device availability now and caches the answer. */
  refreshDevice(): Promise<boolean>;
  /** Cached device availability, or null if not checked yet (or invalidated). */
  deviceStatus(): boolean | null;
  /** Bucket stats, for the dashboard. */
  stats(): Promise<Record<string, BucketStats>>;
}

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function createDownshift<T extends Record<string, TaskDefinition>>(
  options: CreateDownshiftOptions<T>,
): Downshift<T> {
  const adapter = options.adapter;
  const configSource = options.config ?? staticConfig();
  const statsStore = options.stats ?? new MemoryStatsStore();
  const weights: DecideWeights = { ...DEFAULT_WEIGHTS, ...options.weights };
  const intents = options.intents ?? DEFAULT_INTENTS;
  const deviceLanguages = options.deviceLanguages ?? ['en'];
  const isOnline = options.isOnline ?? (() => true);
  const now = options.now ?? (() => performance.now());
  const events = new Emitter<DownshiftEvents>();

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

  async function runTriage(input: string): Promise<TriageOutcome> {
    const start = now();
    let res: ModelResponse;
    try {
      res = await adapter.run('device', buildTriageRequest(input, intents));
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
    if (res.servedBy === 'IN_CLOUD') invalidateDevice(); // the SDK fell back: Nano is gone
    const parsed = parseTriage(res.text, intents);
    return parsed.ok
      ? { valid: true, signals: parsed.signals, raw: res.text, latencyMs, servedBy: res.servedBy }
      : { valid: false, errors: parsed.errors, raw: res.text, latencyMs, servedBy: res.servedBy };
  }

  async function run(taskName: keyof T & string, req: RunRequest): Promise<RunResult> {
    const def = options.tasks[taskName];
    if (!def) throw new DownshiftError('unknown-task', `Unknown task "${taskName}"`);
    const task = def.name ?? taskName;
    const privacy = def.privacy ?? 'normal';
    const config = configSource.get();
    const online = isOnline();
    const start = now();

    const request: ModelRequest = {
      system: def.system,
      prompt: formatPrompt(req.input, req.context),
      allowFallback: privacy !== 'device-only',
      ...(def.schema ? { schema: def.schema } : {}),
    };
    const promptTokens = estimateTokens(`${request.system}\n${request.prompt}`);

    // Stage 1: rules.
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

    // Stages 2-3: triage and decide, only when no rule settled the route.
    let side: Side;
    let reason: string;
    let triage: TriageOutcome | null = null;
    let decision: Decision | null = null;
    let bucket: string | null = null;
    if (rule) {
      side = rule.side;
      reason = rule.reason;
    } else {
      triage = await runTriage(req.input);
      const signals = triage.valid ? triage.signals : null;
      bucket = bucketKey(task, signals);
      decision = decide(task, signals, await statsStore.get(bucket), config, weights);
      side = decision.side;
      reason = decisionReason(decision, signals);
    }

    if (privacy === 'device-only' && !(await deviceAvailable())) {
      throw new DownshiftError(
        'device-unavailable',
        `Task "${task}" is device-only and the on-device model is unavailable`,
      );
    }

    events.emit('route', { task, side, reason });

    // Stage 4: execute.
    // Milestone 4 hook: when side === 'cloud' and config.instantDraft, start a device
    // draft in parallel here and emit 'draft'.
    let route: Route = side;
    const execStart = now();
    let res: ModelResponse;
    let checks: CheckReport | null = null;
    let cascadeMs: number | null = null;
    let executeMs: number;

    const cascade = async (failed: string, deviceText: string | null) => {
      events.emit('cascade', { task, failed, deviceText });
      const cascadeStart = now();
      const cloudRes = await adapter.run('cloud', { ...request, allowFallback: true });
      cascadeMs = now() - cascadeStart;
      route = 'device->cloud';
      reason = `cascade:${failed}`;
      return cloudRes;
    };

    try {
      res = await adapter.run(side, request);
      executeMs = now() - execStart;
    } catch (e) {
      executeMs = now() - execStart;
      if (side !== 'device' || privacy === 'device-only' || !online) throw e;
      invalidateDevice();
      res = await cascade('device-error', null);
    }

    if (route === 'device' && res.servedBy === 'IN_CLOUD') {
      invalidateDevice();
      if (privacy === 'device-only') {
        throw new DownshiftError(
          'privacy-violation',
          `Device-only task "${task}" was served in the cloud; check the adapter's fallback setting`,
        );
      }
    }

    // Stage 5: verify device answers; cascade to cloud on failure.
    if (route === 'device' && res.servedBy === 'ON_DEVICE') {
      const text = def.schema ? res.text.trim() : cleanText(res.text);
      const parsed = def.schema ? parseJsonLoose(text) : null;
      checks = runChecks(
        [...(def.schema ? [schemaValid(def.schema)] : []), ...(def.checks ?? [])],
        {
          text,
          ...(parsed?.ok ? { json: parsed.value } : {}),
          input: req.input,
          context: req.context,
          task,
        },
      );
      // Device-only never leaves the device; offline can't reach the cloud.
      if (!checks.passed && privacy !== 'device-only' && online) {
        res = await cascade(checks.failed[0]!.check, text);
      }
    }

    const text = def.schema ? res.text.trim() : cleanText(res.text);
    let json: unknown;
    if (def.schema) {
      const parsed = parseJsonLoose(text);
      if (parsed.ok) json = parsed.value;
    }
    const estimated = res.inputTokens === undefined || res.outputTokens === undefined;
    const tokens = {
      input: res.inputTokens ?? estimateTokens(`${request.system}\n${request.prompt}`),
      output: res.outputTokens ?? estimateTokens(res.text),
      estimated,
    };

    const result: RunResult = {
      task,
      text,
      ...(json !== undefined ? { json } : {}),
      route,
      reason,
      servedBy: res.servedBy,
      latencyMs: now() - start,
      timings: { rulesMs, triageMs: triage?.latencyMs ?? null, executeMs, cascadeMs },
      tokens,
      costAvoidedUsd: costAvoidedUsd(res.servedBy === 'ON_DEVICE', tokens, config),
      bucket,
      triage,
      decision,
      checks,
    };
    events.emit('result', result);
    return result;
  }

  return {
    run,
    on: (event, listener) => events.on(event, listener),
    off: (event, listener) => events.off(event, listener),
    refreshDevice: () => {
      invalidateDevice();
      return deviceAvailable();
    },
    deviceStatus: () => deviceKnown,
    stats: () => statsStore.all(),
  };
}
