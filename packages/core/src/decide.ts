import type { BucketStats, Decision, DownshiftConfig, TriageSignals } from './types';

/** Every tunable number in the decide stage lives here. */
export interface DecideWeights {
  /** Weights of the triage signals. They're normalized, so only ratios matter. */
  complexity: number;
  reasoning: number;
  sentiment: number;
  /**
   * Complexity 1..5 mapped to a 0..1 device-suitability value. Non-linear on purpose:
   * complexity 4+ should almost never reach the device on its own.
   */
  complexityScale: readonly [number, number, number, number, number];
  /** Share of the final score that comes from the bucket's learned pass rate (0..1). */
  passRate: number;
  /** Triage score assumed when triage is missing or unsure; low means "lean cloud". */
  uncertainPrior: number;
  /** Beta prior for pass rate before any spot-checks: passes / n. */
  priorPasses: number;
  priorN: number;
  /** Learned threshold adjustment. */
  minSamples: number;
  learningGain: number;
  maxAdjustment: number;
}

export const DEFAULT_WEIGHTS: DecideWeights = {
  complexity: 0.45,
  reasoning: 0.2,
  sentiment: 0.15,
  passRate: 0.2,
  complexityScale: [1, 0.85, 0.55, 0.2, 0],
  uncertainPrior: 0.3,
  priorPasses: 4,
  priorN: 5,
  minSamples: 10,
  learningGain: 0.5,
  maxAdjustment: 0.2,
};

/** Bucket key: task:intent:complexity. Invalid triage lands in task:unknown:0. */
export function bucketKey(task: string, signals: TriageSignals | null): string {
  return signals ? `${task}:${signals.intent}:${signals.complexity}` : `${task}:unknown:0`;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Smoothed pass rate with a Beta prior, so one bad spot-check doesn't swing routing. */
export function passRate(stats: BucketStats | undefined, w: DecideWeights = DEFAULT_WEIGHTS) {
  const n = stats?.n ?? 0;
  const passes = stats?.passes ?? 0;
  return (passes + w.priorPasses) / (n + w.priorN);
}

/**
 * Learned threshold shift. A bucket below the target pass rate raises its threshold
 * (harder to reach device); a strong bucket lowers it. No shift until minSamples.
 */
export function learnedAdjustment(
  stats: BucketStats | undefined,
  targetPassRate: number,
  w: DecideWeights = DEFAULT_WEIGHTS,
): number {
  if (!stats || stats.n < w.minSamples) return 0;
  const raw = (targetPassRate - stats.passes / stats.n) * w.learningGain;
  return clamp(raw, -w.maxAdjustment, w.maxAdjustment);
}

/** Threshold lookup: most specific override, else the default. */
export function baseThreshold(
  bucket: string,
  config: DownshiftConfig,
): { value: number; source: 'default' | 'override' } {
  const parts = bucket.split(':');
  for (let i = parts.length; i >= 1; i--) {
    const key = parts.slice(0, i).join(':');
    const v = config.thresholdOverrides[key];
    if (v !== undefined) return { value: v, source: 'override' };
  }
  return { value: config.thresholdDefault, source: 'default' };
}

/**
 * Stage 3: score in 0..1 (higher = better suited to the device). Device if
 * score >= threshold. Exactly at the threshold goes to the device.
 */
export function decide(
  task: string,
  signals: TriageSignals | null,
  stats: BucketStats | undefined,
  config: DownshiftConfig,
  w: DecideWeights = DEFAULT_WEIGHTS,
): Decision {
  const bucket = bucketKey(task, signals);
  const factors = {
    complexity: signals ? w.complexityScale[clamp(Math.round(signals.complexity), 1, 5) - 1]! : 0,
    reasoning: signals ? (signals.needsReasoning ? 0 : 1) : 0,
    sentiment: signals ? (signals.sentiment === 'negative' ? 0 : 1) : 0,
    confidence: signals ? clamp(signals.confidence, 0, 1) : 0,
    passRate: passRate(stats, w),
  };

  const signalWeight = w.complexity + w.reasoning + w.sentiment;
  const signalScore =
    (w.complexity * factors.complexity +
      w.reasoning * factors.reasoning +
      w.sentiment * factors.sentiment) /
    signalWeight;
  // Low confidence pulls the triage score toward the (cloud-leaning) uncertain prior.
  const triageScore =
    factors.confidence * signalScore + (1 - factors.confidence) * w.uncertainPrior;
  const score = (1 - w.passRate) * triageScore + w.passRate * factors.passRate;

  const base = baseThreshold(bucket, config);
  const adjustment = learnedAdjustment(stats, config.targetPassRate, w);
  const threshold = clamp(base.value + adjustment, 0, 1);

  return {
    side: score >= threshold ? 'device' : 'cloud',
    score,
    threshold,
    bucket,
    factors,
    thresholdSource: base.source,
    learnedAdjustment: adjustment,
  };
}

/**
 * Short machine-readable reason. For cloud, names the signal that hurt the score most;
 * for device, the score against the threshold.
 */
export function decisionReason(d: Decision, signals: TriageSignals | null): string {
  if (!signals) return 'triage:invalid';
  if (d.side === 'device') return `triage:score=${d.score.toFixed(2)}>=${d.threshold.toFixed(2)}`;
  if (signals.complexity >= 4) return `triage:complexity=${signals.complexity}`;
  if (signals.needsReasoning) return 'triage:needs-reasoning';
  if (signals.sentiment === 'negative') return 'triage:sentiment=negative';
  if (signals.confidence < 0.5) return `triage:confidence=${signals.confidence.toFixed(2)}`;
  if (d.thresholdSource === 'override' || d.learnedAdjustment > 0)
    return `bucket:threshold=${d.threshold.toFixed(2)}`;
  return `triage:score=${d.score.toFixed(2)}<${d.threshold.toFixed(2)}`;
}
