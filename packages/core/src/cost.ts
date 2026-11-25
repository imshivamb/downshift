import type { DownshiftConfig } from './types';

/** True when both cloud prices are configured. A price of 0 means "unknown". */
export function pricesKnown(config: Pick<DownshiftConfig, 'priceInputPer1k' | 'priceOutputPer1k'>) {
  return config.priceInputPer1k > 0 && config.priceOutputPer1k > 0;
}

/** USD a cloud call with these token counts would cost, or null when prices are unknown. */
export function cloudCostUsd(
  tokens: { input: number; output: number },
  config: Pick<DownshiftConfig, 'priceInputPer1k' | 'priceOutputPer1k'>,
): number | null {
  if (!pricesKnown(config)) return null;
  return (
    (tokens.input / 1000) * config.priceInputPer1k +
    (tokens.output / 1000) * config.priceOutputPer1k
  );
}

/**
 * Cloud cost avoided by an answer. Device-served answers avoid what the cloud call would
 * have cost; cloud-served answers (including cascades) avoid nothing.
 */
export function costAvoidedUsd(
  servedOnDevice: boolean,
  tokens: { input: number; output: number },
  config: Pick<DownshiftConfig, 'priceInputPer1k' | 'priceOutputPer1k'>,
): number | null {
  if (!pricesKnown(config)) return null;
  return servedOnDevice ? cloudCostUsd(tokens, config) : 0;
}
