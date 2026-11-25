import { parseJsonLoose, validateSchema, type JsonSchema } from './schema';
import type { ModelRequest, TriageSignals } from './types';

export const DEFAULT_INTENTS = ['question', 'request', 'complaint', 'other'] as const;

export function triageSchema(intents: readonly string[]): JsonSchema {
  return {
    type: 'object',
    properties: {
      intent: { type: 'string', enum: intents },
      complexity: { type: 'integer', minimum: 1, maximum: 5 },
      sentiment: { type: 'string', enum: ['positive', 'neutral', 'negative'] },
      needsReasoning: { type: 'boolean' },
      confidence: { type: 'number', minimum: 0, maximum: 1 },
    },
    required: ['intent', 'complexity', 'sentiment', 'needsReasoning', 'confidence'],
  };
}

const TRIAGE_SYSTEM = (intents: readonly string[]) =>
  [
    'You classify one incoming message. Respond with JSON only.',
    `intent: one of ${intents.join(', ')}.`,
    'complexity: 1 = a single simple fact (yes/no, price, size), 3 = several facts or a ' +
      'mild problem, 5 = a dispute, refund, angry customer, or many questions at once.',
    'sentiment: positive, neutral or negative.',
    'needsReasoning: true if answering needs policy judgment, calculation or several steps.',
    'confidence: 0 to 1, how sure you are of this classification.',
  ].join('\n');

/** Stage 2 request: one short, single-turn, schema-constrained device call. */
export function buildTriageRequest(input: string, intents: readonly string[]): ModelRequest {
  return {
    system: TRIAGE_SYSTEM(intents),
    prompt: `Message:\n${input}`,
    schema: triageSchema(intents),
  };
}

/** Parses and validates triage output. Never throws: invalid output is reported as errors. */
export function parseTriage(
  text: string,
  intents: readonly string[],
): { ok: true; signals: TriageSignals } | { ok: false; errors: string[] } {
  const parsed = parseJsonLoose(text);
  if (!parsed.ok) return { ok: false, errors: ['not JSON'] };
  const errors = validateSchema(triageSchema(intents), parsed.value);
  if (errors.length) return { ok: false, errors };
  const v = parsed.value as TriageSignals;
  return {
    ok: true,
    signals: {
      intent: v.intent,
      complexity: v.complexity,
      sentiment: v.sentiment,
      needsReasoning: v.needsReasoning,
      confidence: v.confidence,
    },
  };
}
