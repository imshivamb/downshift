import { describe, expect, it } from 'vitest';
import {
  buildMergedRequest,
  buildTriageRequest,
  extractEarlySignals,
  extractPartialReply,
  mergedSchema,
  parseMerged,
  parseTriage,
  triageSchema,
} from '../src';
import { mergedJson, triageJson } from './fake-adapter';

const intents = ['question', 'complaint'];

describe('triage', () => {
  it('builds a single-turn, schema-constrained request', () => {
    const req = buildTriageRequest('hello', intents);
    expect(req.prompt).toBe('Message:\nhello');
    expect(req.schema).toEqual(triageSchema(intents));
    expect(req.system).toContain('question|complaint');
    expect(req.label).toBe('triage');
  });

  it('parses valid output', () => {
    expect(parseTriage(triageJson(), intents)).toEqual({
      ok: true,
      signals: {
        intent: 'question',
        complexity: 1,
        sentiment: 'neutral',
      },
    });
  });

  it('accepts JSON wrapped in a code fence', () => {
    expect(parseTriage('```json\n' + triageJson() + '\n```', intents).ok).toBe(true);
  });

  it('rejects non-JSON without throwing', () => {
    expect(parseTriage('I think this is easy', intents)).toEqual({
      ok: false,
      errors: ['not JSON'],
    });
  });

  it('rejects out-of-range, unknown and missing fields', () => {
    const bad = (over: Record<string, unknown>) => parseTriage(triageJson(over), intents);
    expect(bad({ complexity: 7 }).ok).toBe(false);
    expect(bad({ complexity: 2.5 }).ok).toBe(false);
    expect(bad({ sentiment: 'neutral' }).ok).toBe(false); // long form is not in the enum
    expect(bad({ intent: 'refund' }).ok).toBe(false);
    expect(bad({ sentiment: 'angry' }).ok).toBe(false);
    expect(parseTriage('{"intent":"question"}', intents)).toMatchObject({ ok: false });
  });
});

describe('merged', () => {
  it('puts classification fields before the reply in the schema', () => {
    expect(Object.keys(mergedSchema(intents).properties!)).toEqual([
      'intent',
      'complexity',
      'sentiment',
      'reply',
    ]);
  });

  it('builds a single-turn request that keeps the task prompt and adds the schema', () => {
    const req = buildMergedRequest(
      { system: 'Be kind.', prompt: 'p', allowFallback: true },
      intents,
    );
    expect(req.system.startsWith('Be kind.\n\nAnswer as JSON with keys')).toBe(true);
    expect(req.label).toBe('merged');
    expect(req.prompt).toBe('p');
    expect(req.allowFallback).toBe(true);
    expect(req.schema).toEqual(mergedSchema(intents));
  });

  it('parses a merged response, or reports errors', () => {
    expect(parseMerged(mergedJson({}, 'Hi!'), intents)).toEqual({
      ok: true,
      signals: { intent: 'question', complexity: 1, sentiment: 'neutral' },
      reply: 'Hi!',
    });
    expect(parseMerged(triageJson(), intents)).toMatchObject({ ok: false });
    expect(parseMerged('nope', intents)).toEqual({ ok: false, errors: ['not JSON'] });
  });
});

describe('extractEarlySignals', () => {
  const full = mergedJson({ complexity: 23 }, 'Yes, in stock.').replace(
    '"complexity":23',
    '"complexity":2',
  );

  it('returns null until all three fields are complete', () => {
    const partial = '{"intent":"question","complexity":2,"sentiment":"ne';
    expect(extractEarlySignals(partial, intents)).toBeNull();
    // number not yet terminated: "2" could still become "23"
    expect(
      extractEarlySignals('{"intent":"question","sentiment":"neu","complexity":2', intents),
    ).toBeNull();
  });

  it('reads the fields once the reply starts, before it ends', () => {
    const partial = full.slice(0, full.indexOf('"reply"') + 12);
    expect(extractEarlySignals(partial, intents)).toEqual({
      intent: 'question',
      complexity: 2,
      sentiment: 'neutral',
    });
  });

  it('rejects invalid early values', () => {
    expect(extractEarlySignals(mergedJson({ complexity: 9 }), intents)).toBeNull();
    expect(extractEarlySignals(mergedJson({ intent: 'nope' }), intents)).toBeNull();
    expect(extractEarlySignals('{"intent":"question"}', intents)).toBeNull();
  });

  it('handles fields in a different order and maps short sentiment codes', () => {
    const text = '{"sentiment":"neg","complexity":5,"intent":"complaint","reply":"';
    expect(extractEarlySignals(text, intents)).toEqual({
      intent: 'complaint',
      complexity: 5,
      sentiment: 'negative',
    });
  });
});

describe('extractPartialReply', () => {
  it('returns null before the reply starts', () => {
    expect(extractPartialReply('{"intent":"question"')).toBeNull();
  });

  it('decodes a partial or complete reply with escapes', () => {
    expect(extractPartialReply('{"reply":"Hi \\"you\\",\\nthanks')).toBe('Hi "you",\nthanks');
    expect(extractPartialReply('{"reply": "Done.\\t\\u20b9 5"}')).toBe('Done.\t₹ 5');
    expect(extractPartialReply('{"reply":"a\\/b\\\\c"')).toBe('a/b\\c');
    expect(extractPartialReply('{"reply":"x\\q"')).toBe('xq');
  });

  it('stops cleanly at a cut-off escape', () => {
    expect(extractPartialReply('{"reply":"abc\\')).toBe('abc');
    expect(extractPartialReply('{"reply":"abc\\u20')).toBe('abc');
  });
});
