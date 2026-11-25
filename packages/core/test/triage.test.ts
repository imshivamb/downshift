import { describe, expect, it } from 'vitest';
import { buildTriageRequest, parseTriage, triageSchema } from '../src';
import { triageJson } from './fake-adapter';

const intents = ['question', 'complaint'];

describe('triage', () => {
  it('builds a single-turn, schema-constrained request', () => {
    const req = buildTriageRequest('hello', intents);
    expect(req.prompt).toBe('Message:\nhello');
    expect(req.schema).toEqual(triageSchema(intents));
    expect(req.system).toContain('question, complaint');
  });

  it('parses valid output', () => {
    expect(parseTriage(triageJson(), intents)).toEqual({
      ok: true,
      signals: {
        intent: 'question',
        complexity: 1,
        sentiment: 'neutral',
        needsReasoning: false,
        confidence: 0.9,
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
    expect(bad({ confidence: 1.2 }).ok).toBe(false);
    expect(bad({ intent: 'refund' }).ok).toBe(false);
    expect(bad({ sentiment: 'angry' }).ok).toBe(false);
    expect(bad({ needsReasoning: 'no' }).ok).toBe(false);
    expect(parseTriage('{"intent":"question"}', intents)).toMatchObject({ ok: false });
  });
});
