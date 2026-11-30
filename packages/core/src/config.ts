import type { ConfigSource, DownshiftConfig } from './types';

/**
 * Safe defaults. Prices default to 0 ("unknown") on purpose: real prices must come
 * from the config source (Remote Config), never from code.
 */
export const DEFAULT_CONFIG: DownshiftConfig = {
  thresholdDefault: 0.6,
  thresholdOverrides: {},
  spotCheckRate: 0.1,
  targetPassRate: 0.9,
  learningMinSamples: 5,
  maxDeviceInputTokens: 1500,
  priceInputPer1k: 0,
  priceOutputPer1k: 0,
  deviceKillSwitch: false,
  instantDraft: true,
  preRouteMaxChars: 600,
  preRouteMaxQuestions: 3,
  preRouteKeywords: [
    'refund',
    'money back',
    'paisa wapas',
    'paise wapas',
    'paisa vapas',
    'paise vapas',
    'consumer court',
    'cancel',
    'complaint',
    'chargeback',
    'legal',
    'lawyer',
    'police',
    'fraud',
  ],
};

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const unit = (v: unknown, fallback: number) => (isNum(v) && v >= 0 && v <= 1 ? v : fallback);
const nonNeg = (v: unknown, fallback: number) => (isNum(v) && v >= 0 ? v : fallback);

/**
 * Merges raw values over the defaults, dropping anything out of range so a typo in the
 * console can't, say, set the threshold to 0 and send everything to the device.
 */
export function resolveConfig(
  raw: Partial<Record<keyof DownshiftConfig, unknown>>,
): DownshiftConfig {
  const d = DEFAULT_CONFIG;
  const overrides: Record<string, number> = {};
  if (raw.thresholdOverrides && typeof raw.thresholdOverrides === 'object') {
    for (const [k, v] of Object.entries(raw.thresholdOverrides)) {
      if (isNum(v) && v >= 0 && v <= 1) overrides[k] = v;
    }
  }
  return {
    thresholdDefault: unit(raw.thresholdDefault, d.thresholdDefault),
    thresholdOverrides: overrides,
    spotCheckRate: unit(raw.spotCheckRate, d.spotCheckRate),
    targetPassRate: unit(raw.targetPassRate, d.targetPassRate),
    learningMinSamples: Math.round(nonNeg(raw.learningMinSamples, d.learningMinSamples)),
    maxDeviceInputTokens: nonNeg(raw.maxDeviceInputTokens, d.maxDeviceInputTokens),
    priceInputPer1k: nonNeg(raw.priceInputPer1k, d.priceInputPer1k),
    priceOutputPer1k: nonNeg(raw.priceOutputPer1k, d.priceOutputPer1k),
    deviceKillSwitch:
      typeof raw.deviceKillSwitch === 'boolean' ? raw.deviceKillSwitch : d.deviceKillSwitch,
    instantDraft: typeof raw.instantDraft === 'boolean' ? raw.instantDraft : d.instantDraft,
    preRouteMaxChars: nonNeg(raw.preRouteMaxChars, d.preRouteMaxChars),
    preRouteMaxQuestions: nonNeg(raw.preRouteMaxQuestions, d.preRouteMaxQuestions),
    preRouteKeywords:
      Array.isArray(raw.preRouteKeywords) &&
      raw.preRouteKeywords.every((k) => typeof k === 'string')
        ? (raw.preRouteKeywords as string[]).map((k) => k.trim()).filter(Boolean)
        : d.preRouteKeywords,
  };
}

/** A fixed config, for tests and apps without Remote Config. */
export function staticConfig(values: Partial<DownshiftConfig> = {}): ConfigSource {
  const config = resolveConfig(values);
  return { get: () => config };
}
