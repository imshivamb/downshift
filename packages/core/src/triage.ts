import { parseJsonLoose, validateSchema, type JsonSchema } from './schema';
import type { ModelRequest, Sentiment, TriageSignals } from './types';

export const DEFAULT_INTENTS = ['question', 'request', 'complaint', 'other'] as const;

/** Short sentiment codes keep the generated JSON (and so decide time) small. */
const SENTIMENT_CODES = { pos: 'positive', neu: 'neutral', neg: 'negative' } as const;
type SentimentCode = keyof typeof SENTIMENT_CODES;

/**
 * Classification fields. Property order matters: models emit fields in schema order,
 * so putting these first lets a streamed call be routed before the reply is written.
 */
function signalProperties(intents: readonly string[]): Record<string, JsonSchema> {
  return {
    intent: { type: 'string', enum: intents },
    complexity: { type: 'integer', minimum: 1, maximum: 5 },
    sentiment: { type: 'string', enum: Object.keys(SENTIMENT_CODES) },
  };
}

const SIGNAL_KEYS = ['intent', 'complexity', 'sentiment'];

export function triageSchema(intents: readonly string[]): JsonSchema {
  return { type: 'object', properties: signalProperties(intents), required: SIGNAL_KEYS };
}

/** Classification fields first, then the reply. */
export function mergedSchema(intents: readonly string[]): JsonSchema {
  return {
    type: 'object',
    properties: { ...signalProperties(intents), reply: { type: 'string' } },
    required: [...SIGNAL_KEYS, 'reply'],
  };
}

/** Kept short on purpose: on-device latency is dominated by prompt prefill. */
const classificationGuide = (intents: readonly string[]) =>
  `intent: ${intents.join('|')}. ` +
  'complexity: 1-5 (1 = one simple fact like stock or price, 3 = a few facts, ' +
  '5 = dispute, refund, angry, or many questions). sentiment: pos|neu|neg.';

/** two-call mode: one short, single-turn, schema-constrained classification call. */
export function buildTriageRequest(input: string, intents: readonly string[]): ModelRequest {
  return {
    system: `You classify one incoming message. Respond with JSON only.\n${classificationGuide(intents)}`,
    prompt: `Message:\n${input}`,
    schema: triageSchema(intents),
    label: 'triage',
  };
}

/** merged mode: classify and reply in one single-turn call. */
export function buildMergedRequest(
  task: ModelRequest,
  intents: readonly string[],
): ModelRequest & { schema: JsonSchema } {
  return {
    ...task,
    system:
      `${task.system}\n\n` +
      'Answer as JSON with keys intent, complexity, sentiment, reply. ' +
      `${classificationGuide(intents)} reply: your reply, following the instructions above.`,
    schema: mergedSchema(intents),
    label: 'merged',
  };
}

type Parsed<T> = { ok: true; value: T } | { ok: false; errors: string[] };

function parseAgainst<T>(text: string, schema: JsonSchema): Parsed<T> {
  const parsed = parseJsonLoose(text);
  if (!parsed.ok) return { ok: false, errors: ['not JSON'] };
  const errors = validateSchema(schema, parsed.value);
  return errors.length ? { ok: false, errors } : { ok: true, value: parsed.value as T };
}

interface RawSignals {
  intent: string;
  complexity: number;
  sentiment: SentimentCode;
}

const toSignals = (v: RawSignals): TriageSignals => ({
  intent: v.intent,
  complexity: v.complexity,
  sentiment: SENTIMENT_CODES[v.sentiment] as Sentiment,
});

/** Parses and validates triage output. Never throws: invalid output is reported as errors. */
export function parseTriage(
  text: string,
  intents: readonly string[],
): { ok: true; signals: TriageSignals } | { ok: false; errors: string[] } {
  const r = parseAgainst<RawSignals>(text, triageSchema(intents));
  return r.ok ? { ok: true, signals: toSignals(r.value) } : r;
}

/** Parses a merged response. Never throws. */
export function parseMerged(
  text: string,
  intents: readonly string[],
): { ok: true; signals: TriageSignals; reply: string } | { ok: false; errors: string[] } {
  const r = parseAgainst<RawSignals & { reply: string }>(text, mergedSchema(intents));
  return r.ok ? { ok: true, signals: toSignals(r.value), reply: r.value.reply } : r;
}

const FIELD = {
  intent: /"intent"\s*:\s*"([^"\\]*)"/,
  sentiment: /"sentiment"\s*:\s*"([^"\\]*)"/,
  // A number is only complete once a delimiter follows it.
  complexity: /"complexity"\s*:\s*(-?\d+(?:\.\d+)?)\s*[,}]/,
};

/**
 * Reads the classification fields from a partial, still-streaming JSON response.
 * Returns them once all three are present and valid, else null.
 */
export function extractEarlySignals(
  partial: string,
  intents: readonly string[],
): TriageSignals | null {
  const intent = FIELD.intent.exec(partial)?.[1];
  const sentiment = FIELD.sentiment.exec(partial)?.[1];
  const complexity = FIELD.complexity.exec(partial)?.[1];
  if (intent === undefined || sentiment === undefined || complexity === undefined) return null;
  const candidate = { intent, sentiment, complexity: Number(complexity) };
  return validateSchema(triageSchema(intents), candidate).length
    ? null
    : toSignals(candidate as RawSignals);
}

const ESCAPES: Record<string, string> = {
  '"': '"',
  '\\': '\\',
  '/': '/',
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
};

/**
 * Reads the (possibly unfinished) "reply" string from a partial JSON response, decoding
 * escapes. Returns null until the reply field has started.
 */
export function extractPartialReply(partial: string): string | null {
  const start = /"reply"\s*:\s*"/.exec(partial);
  if (!start) return null;
  let out = '';
  for (let i = start.index + start[0].length; i < partial.length; i++) {
    const ch = partial[i]!;
    if (ch === '"') break;
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = partial[i + 1];
    if (next === undefined) break; // escape cut off mid-stream
    if (next === 'u') {
      const hex = partial.slice(i + 2, i + 6);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) break;
      out += String.fromCharCode(parseInt(hex, 16));
      i += 5;
    } else {
      out += ESCAPES[next] ?? next;
      i += 1;
    }
  }
  return out;
}
