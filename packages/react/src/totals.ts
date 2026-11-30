import type { RunResult, SpotCheckOutcome } from '@imshivamb/downshift';

/** Running totals for a dashboard, built from Downshift's `result` and `spotcheck` events. */
export interface DownshiftTotals {
  requests: number;
  device: number;
  cloud: number;
  cascades: number;
  /** cloud->device: the cloud failed and a device answer was used. */
  fallbacks: number;
  costAvoidedUsd: number;
  /** False when prices aren't configured (cost unknown). */
  pricesKnown: boolean;
  /** Recent end-to-end latencies by where the answer ran, newest last (capped). */
  latency: { device: number[]; cloud: number[] };
  spotChecks: number;
  spotCheckPasses: number;
}

const CAP = 500;

export const emptyTotals = (): DownshiftTotals => ({
  requests: 0,
  device: 0,
  cloud: 0,
  cascades: 0,
  fallbacks: 0,
  costAvoidedUsd: 0,
  pricesKnown: true,
  latency: { device: [], cloud: [] },
  spotChecks: 0,
  spotCheckPasses: 0,
});

const push = (xs: number[], x: number) => [...xs, x].slice(-CAP);

export function addResult(t: DownshiftTotals, r: RunResult): DownshiftTotals {
  if (r.skipped) return t;
  const onDevice = r.servedBy === 'ON_DEVICE';
  return {
    ...t,
    requests: t.requests + 1,
    device: t.device + (onDevice ? 1 : 0),
    cloud: t.cloud + (onDevice ? 0 : 1),
    cascades: t.cascades + (r.route === 'device->cloud' ? 1 : 0),
    fallbacks: t.fallbacks + (r.route === 'cloud->device' ? 1 : 0),
    costAvoidedUsd: t.costAvoidedUsd + (r.costAvoidedUsd ?? 0),
    pricesKnown: t.pricesKnown && r.costAvoidedUsd !== null,
    latency: {
      device: onDevice ? push(t.latency.device, r.latencyMs) : t.latency.device,
      cloud: onDevice ? t.latency.cloud : push(t.latency.cloud, r.latencyMs),
    },
  };
}

export function addSpotCheck(t: DownshiftTotals, o: SpotCheckOutcome): DownshiftTotals {
  if (o.passed === null) return t;
  return {
    ...t,
    spotChecks: t.spotChecks + 1,
    spotCheckPasses: t.spotCheckPasses + (o.passed ? 1 : 0),
  };
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** The numbers a dashboard shows. Percentages are 0..100; null when there's no data. */
export function summarizeTotals(t: DownshiftTotals) {
  return {
    requests: t.requests,
    onDevicePct: t.requests ? (t.device / t.requests) * 100 : null,
    cloudCalls: t.cloud,
    cascades: t.cascades,
    fallbacks: t.fallbacks,
    costAvoidedUsd: t.pricesKnown ? t.costAvoidedUsd : null,
    deviceP50Ms: median(t.latency.device),
    cloudP50Ms: median(t.latency.cloud),
    spotChecks: t.spotChecks,
    spotCheckPassPct: t.spotChecks ? (t.spotCheckPasses / t.spotChecks) * 100 : null,
  };
}
