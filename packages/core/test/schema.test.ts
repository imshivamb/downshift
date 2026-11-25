import { describe, expect, it } from 'vitest';
import { parseJsonLoose, validateSchema, type JsonSchema } from '../src';

const schema: JsonSchema = {
  type: 'object',
  properties: {
    n: { type: 'integer', minimum: 1, maximum: 5 },
    x: { type: 'number' },
    s: { type: 'string', enum: ['a', 'b'], minLength: 1, maxLength: 1 },
    tags: { type: 'array', items: { type: 'string' } },
    flag: { type: 'boolean' },
    nil: { type: 'null' },
  },
  required: ['n'],
  additionalProperties: false,
};

describe('validateSchema', () => {
  it('accepts a valid value', () => {
    expect(
      validateSchema(schema, { n: 3, x: 1.5, s: 'a', tags: ['t'], flag: true, nil: null }),
    ).toEqual([]);
  });

  it('reports type, enum, range, length, required, extra and nested errors', () => {
    expect(validateSchema(schema, [])).toEqual(['$: expected object, got array']);
    expect(validateSchema(schema, { n: 2.5 })).toEqual(['$.n: expected integer, got number']);
    expect(validateSchema(schema, { n: 0 })).toEqual(['$.n: 0 < minimum 1']);
    expect(validateSchema(schema, { n: 9 })).toEqual(['$.n: 9 > maximum 5']);
    expect(validateSchema(schema, { n: 1, x: Number.NaN })).toEqual([
      '$.x: expected number, got number',
    ]);
    expect(validateSchema(schema, { n: 1, s: 'c' })).toEqual(['$.s: "c" not in enum']);
    expect(validateSchema(schema, { n: 1, s: '' })).toEqual([
      '$.s: "" not in enum',
      '$.s: shorter than 1',
    ]);
    expect(validateSchema(schema, { n: 1, s: 'ab' })).toContain('$.s: longer than 1');
    expect(validateSchema(schema, { n: 1, tags: ['ok', 2] })).toEqual([
      '$.tags[1]: expected string, got number',
    ]);
    expect(validateSchema(schema, {})).toEqual(['$.n: required']);
    expect(validateSchema(schema, { n: 1, extra: 1 })).toEqual(['$.extra: not allowed']);
  });

  it('allows unknown properties unless additionalProperties is false', () => {
    expect(validateSchema({ type: 'object' }, { any: 1 })).toEqual([]);
  });
});

describe('parseJsonLoose', () => {
  it('parses plain, fenced and prose-wrapped JSON', () => {
    expect(parseJsonLoose('{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
    expect(parseJsonLoose('```json\n{"a":1}\n```')).toEqual({ ok: true, value: { a: 1 } });
    expect(parseJsonLoose('Sure! [1,2] done')).toEqual({ ok: true, value: [1, 2] });
  });

  it('fails cleanly on non-JSON', () => {
    expect(parseJsonLoose('nope')).toEqual({ ok: false });
    expect(parseJsonLoose('{broken')).toEqual({ ok: false });
  });
});
