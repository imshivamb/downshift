import { parseJsonLoose, validateSchema, type JsonSchema } from './schema';
import type { BucketStats, Grade, ModelRequest } from './types';

/**
 * Spot-check learning: the cloud grades a sample of on-device answers against a rubric,
 * and each grade updates the pass rate of the answer's bucket. Pure helpers here; the
 * router wires them up in createDownshift.
 */

export const GRADE_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    score: { type: 'integer', minimum: 1, maximum: 5 },
    correct: { type: 'boolean' },
    complete: { type: 'boolean' },
    onPolicy: { type: 'boolean' },
    tone: { type: 'boolean' },
    issue: { type: 'string' },
  },
  required: ['score', 'correct', 'complete', 'onPolicy', 'tone', 'issue'],
};

const GRADER_SYSTEM = [
  'You grade a reply that a small on-device model wrote, before it is sent. Judge it only against the reply instructions, the details and the message given. Respond with JSON only.',
  'correct: every fact in the reply matches the details (prices, stock, sizes, times, policies); nothing is invented.',
  'complete: it answers everything the message asks that the details can answer.',
  'onPolicy: it follows the reply instructions (for example, no promises the instructions forbid).',
  'tone: the tone and length fit the reply instructions.',
  'score: 5 = send as is; 4 = small wording issue only; 3 = one wrong or missing answer; 2 = several problems; 1 = wrong or harmful.',
  'issue: one short sentence naming the main problem, without quoting personal details; empty if none.',
].join('\n');

export function buildGradeRequest(args: {
  /** The task's (cloud) system prompt: the instructions the reply had to follow. */
  instructions: string;
  input: string;
  /** The details the reply should be grounded in, already formatted. */
  facts: string;
  answer: string;
}): ModelRequest {
  const prompt = [
    `Reply instructions:\n${args.instructions}`,
    args.facts ? `Details:\n${args.facts}` : '',
    `Message:\n${args.input}`,
    `Reply to grade:\n${args.answer}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  return { system: GRADER_SYSTEM, prompt, schema: GRADE_SCHEMA, label: 'grade' };
}

export function parseGrade(text: string): Grade | null {
  const parsed = parseJsonLoose(text);
  if (!parsed.ok || validateSchema(GRADE_SCHEMA, parsed.value).length) return null;
  const g = parsed.value as Grade;
  return { ...g, issue: g.issue.trim() };
}

/** A pass: sendable (4+), factually correct and on-policy. */
export const gradePassed = (g: Grade) => g.score >= 4 && g.correct && g.onPolicy;

/**
 * The question-type bucket above a full bucket: `task:intent:complexity` -> `task:intent`.
 * Learning backs off to it until the narrower bucket has enough grades of its own.
 */
export function intentBucket(bucket: string): string {
  return bucket.split(':').slice(0, 2).join(':');
}

export function recordGrade(
  stats: BucketStats | undefined,
  passed: boolean,
  at: number,
): BucketStats {
  return {
    n: (stats?.n ?? 0) + 1,
    passes: (stats?.passes ?? 0) + (passed ? 1 : 0),
    updatedAt: at,
  };
}

/**
 * The stats a decision learns from: the bucket's own once it has `minSamples` grades,
 * otherwise its question type's (when that has any).
 */
export function learningStats(
  specific: { key: string; stats: BucketStats | undefined },
  coarse: { key: string; stats: BucketStats | undefined },
  minSamples: number,
): { key: string; stats: BucketStats | undefined } {
  if ((specific.stats?.n ?? 0) >= minSamples || !coarse.stats) return specific;
  return coarse;
}
