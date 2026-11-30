import type { FirebaseApp } from 'firebase/app';
import {
  activate,
  ensureInitialized,
  fetchAndActivate,
  getRemoteConfig,
  getValue,
  onConfigUpdate,
  type RemoteConfig,
} from 'firebase/remote-config';
import {
  DEFAULT_CONFIG,
  resolveConfig,
  type ConfigSource,
  type DownshiftConfig,
} from '@imshivamb/downshift';

/** Remote Config parameter names, matching firebase/remoteconfig.template.json. */
export const RC_KEYS = {
  thresholdDefault: 'ds_threshold_default',
  thresholdOverrides: 'ds_threshold_overrides',
  spotCheckRate: 'ds_spotcheck_rate',
  targetPassRate: 'ds_target_pass_rate',
  learningMinSamples: 'ds_learning_min_samples',
  maxDeviceInputTokens: 'ds_max_device_input_tokens',
  priceInputPer1k: 'ds_price_input_per_1k',
  priceOutputPer1k: 'ds_price_output_per_1k',
  deviceKillSwitch: 'ds_device_kill_switch',
  instantDraft: 'ds_instant_draft',
  preRouteMaxChars: 'ds_preroute_max_chars',
  preRouteMaxQuestions: 'ds_preroute_max_questions',
  preRouteKeywords: 'ds_preroute_keywords',
} as const satisfies Record<keyof DownshiftConfig, string>;

export interface RemoteConfigSource extends ConfigSource {
  readonly remoteConfig: RemoteConfig;
  /** `ds_cloud_model`; empty means the SDK default. */
  cloudModel(): string;
  /** `ds_grader_model`, for spot-checks (milestone 5). */
  graderModel(): string;
  /** `ds_cloud_thinking`: '', 'minimal', 'low', 'medium', 'high', 'off' or a budget. */
  cloudThinking(): string;
  /** `ds_cloud_hedge_ms`: start a duplicate cloud request after this long without progress. */
  cloudHedgeMs(): number;
  /** `ds_cloud_hedge_ttft_ms`: start a duplicate if no first chunk arrives within this. */
  cloudHedgeTtftMs(): number;
  /** Fetches and activates new values. Returns false if the fetch failed. */
  refresh(): Promise<boolean>;
  /** The last fetch error, if any. Defaults stay in effect when fetching fails. */
  readonly lastError: unknown;
  /** Resolves when the initial background fetch settles (true = fetched). */
  readonly ready: Promise<boolean>;
  /**
   * Listens for real-time updates: when a template is published in the console, the new
   * values are activated and `listener` gets the changed parameter keys. Routing reads
   * the config per request, so the next request already uses them. Returns unsubscribe.
   */
  onUpdate(listener: (changedKeys: string[]) => void): () => void;
  /** The last real-time listener error, if any (e.g. the Realtime API is disabled). */
  readonly liveError: unknown;
}

const nonNegative = (v: number, fallback: number) => (Number.isFinite(v) && v >= 0 ? v : fallback);

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined; // resolveConfig falls back to the default
  }
}

/**
 * ConfigSource backed by Remote Config. In-app defaults mirror the core defaults
 * (prices 0 = unknown, model names empty); the console provides the real values.
 *
 * Resolves as soon as the last activated (cached) values are loaded; the network fetch
 * runs in the background so the app never waits on it. Values are read on every `get()`,
 * so a completed fetch applies to the next request. Never throws: if the fetch fails,
 * cached or default values apply and `lastError` is set.
 */
export async function createRemoteConfigSource(
  app: FirebaseApp,
  {
    minimumFetchIntervalMillis = 60_000,
    fetchTimeoutMillis = 10_000,
  }: { minimumFetchIntervalMillis?: number; fetchTimeoutMillis?: number } = {},
): Promise<RemoteConfigSource> {
  const rc = getRemoteConfig(app);
  rc.settings.minimumFetchIntervalMillis = minimumFetchIntervalMillis;
  rc.settings.fetchTimeoutMillis = fetchTimeoutMillis;
  rc.defaultConfig = {
    [RC_KEYS.thresholdDefault]: DEFAULT_CONFIG.thresholdDefault,
    [RC_KEYS.thresholdOverrides]: JSON.stringify(DEFAULT_CONFIG.thresholdOverrides),
    [RC_KEYS.spotCheckRate]: DEFAULT_CONFIG.spotCheckRate,
    [RC_KEYS.targetPassRate]: DEFAULT_CONFIG.targetPassRate,
    [RC_KEYS.learningMinSamples]: DEFAULT_CONFIG.learningMinSamples,
    [RC_KEYS.maxDeviceInputTokens]: DEFAULT_CONFIG.maxDeviceInputTokens,
    [RC_KEYS.priceInputPer1k]: DEFAULT_CONFIG.priceInputPer1k,
    [RC_KEYS.priceOutputPer1k]: DEFAULT_CONFIG.priceOutputPer1k,
    [RC_KEYS.deviceKillSwitch]: DEFAULT_CONFIG.deviceKillSwitch,
    [RC_KEYS.instantDraft]: DEFAULT_CONFIG.instantDraft,
    [RC_KEYS.preRouteMaxChars]: DEFAULT_CONFIG.preRouteMaxChars,
    [RC_KEYS.preRouteMaxQuestions]: DEFAULT_CONFIG.preRouteMaxQuestions,
    [RC_KEYS.preRouteKeywords]: JSON.stringify(DEFAULT_CONFIG.preRouteKeywords),
    ds_cloud_model: '',
    ds_grader_model: '',
    ds_cloud_thinking: 'minimal',
    ds_cloud_hedge_ms: 2500,
    ds_cloud_hedge_ttft_ms: 2500,
  };

  let lastError: unknown = null;
  const refresh = async () => {
    try {
      await fetchAndActivate(rc);
      lastError = null;
      return true;
    } catch (e) {
      lastError = e;
      console.warn('[downshift] Remote Config fetch failed; using defaults', e);
      return false;
    }
  };
  try {
    await ensureInitialized(rc);
  } catch (e) {
    console.warn('[downshift] Remote Config cache unavailable; using defaults', e);
  }
  const ready = refresh();

  let liveError: unknown = null;
  const updateListeners = new Set<(changedKeys: string[]) => void>();
  let unsubscribeLive: (() => void) | null = null;
  const startLive = () => {
    unsubscribeLive ??= onConfigUpdate(rc, {
      next: async (update) => {
        try {
          await activate(rc);
          liveError = null;
          const keys = [...update.getUpdatedKeys()];
          updateListeners.forEach((l) => l(keys));
        } catch (e) {
          liveError = e;
        }
      },
      error: (e) => {
        liveError = e;
        console.warn('[downshift] Remote Config real-time updates stopped', e);
      },
      complete: () => {},
    });
  };

  const num = (key: string) => getValue(rc, key).asNumber();
  const bool = (key: string) => getValue(rc, key).asBoolean();

  return {
    remoteConfig: rc,
    get lastError() {
      return lastError;
    },
    refresh,
    ready,
    get liveError() {
      return liveError;
    },
    onUpdate(listener) {
      updateListeners.add(listener);
      startLive();
      return () => {
        updateListeners.delete(listener);
        if (!updateListeners.size && unsubscribeLive) {
          unsubscribeLive();
          unsubscribeLive = null;
        }
      };
    },
    cloudModel: () => getValue(rc, 'ds_cloud_model').asString().trim(),
    graderModel: () => getValue(rc, 'ds_grader_model').asString().trim(),
    cloudThinking: () => getValue(rc, 'ds_cloud_thinking').asString().trim(),
    cloudHedgeMs: () => nonNegative(getValue(rc, 'ds_cloud_hedge_ms').asNumber(), 2500),
    cloudHedgeTtftMs: () => nonNegative(getValue(rc, 'ds_cloud_hedge_ttft_ms').asNumber(), 2500),
    get: () =>
      resolveConfig({
        thresholdDefault: num(RC_KEYS.thresholdDefault),
        thresholdOverrides: parseJson(getValue(rc, RC_KEYS.thresholdOverrides).asString()),
        spotCheckRate: num(RC_KEYS.spotCheckRate),
        targetPassRate: num(RC_KEYS.targetPassRate),
        learningMinSamples: num(RC_KEYS.learningMinSamples),
        maxDeviceInputTokens: num(RC_KEYS.maxDeviceInputTokens),
        priceInputPer1k: num(RC_KEYS.priceInputPer1k),
        priceOutputPer1k: num(RC_KEYS.priceOutputPer1k),
        deviceKillSwitch: bool(RC_KEYS.deviceKillSwitch),
        instantDraft: bool(RC_KEYS.instantDraft),
        preRouteMaxChars: num(RC_KEYS.preRouteMaxChars),
        preRouteMaxQuestions: num(RC_KEYS.preRouteMaxQuestions),
        preRouteKeywords: parseJson(getValue(rc, RC_KEYS.preRouteKeywords).asString()),
      }),
  };
}
