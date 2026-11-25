import { describe, expect, it } from 'vitest';
import {
  bannedClaims,
  lengthBounds,
  noEmoji,
  requiredFacts,
  runChecks,
  schemaValid,
  type CheckInput,
} from '../src';

const input = (text: string, over: Partial<CheckInput> = {}): CheckInput => ({
  text,
  input: 'How much is the kurta?',
  task: 'reply',
  ...over,
});

describe('checks', () => {
  it('schemaValid', () => {
    const c = schemaValid({ type: 'object', required: ['a'] });
    expect(c.run(input('{"a":1}'))).toEqual({ ok: true });
    expect(c.run(input('{}'))).toEqual({ ok: false, detail: '$.a: required' });
    expect(c.run(input('nope'))).toEqual({ ok: false, detail: 'not JSON' });
  });

  it('lengthBounds', () => {
    const c = lengthBounds({ min: 3, max: 5 });
    expect(c.run(input('  abcd  '))).toEqual({ ok: true });
    expect(c.run(input('ab'))).toEqual({ ok: false, detail: '2 chars < 3' });
    expect(c.run(input('abcdef'))).toEqual({ ok: false, detail: '6 chars > 5' });
    expect(lengthBounds({}).run(input(''))).toMatchObject({ ok: false });
  });

  it('requiredFacts, static and per-request', () => {
    expect(requiredFacts(['₹1,299']).run(input('It is ₹1,299.'))).toEqual({ ok: true });
    expect(requiredFacts(['₹1,299', 'Indigo']).run(input('It is ₹999.'))).toEqual({
      ok: false,
      detail: 'missing: ₹1,299, Indigo',
    });
    const dynamic = requiredFacts(({ input: i }) => (i.includes('kurta') ? ['1299'] : []));
    expect(dynamic.run(input('1299 only'))).toEqual({ ok: true });
    expect(dynamic.run(input('999 only'))).toMatchObject({ ok: false });
  });

  it('bannedClaims with strings, regexes and an unless escape', () => {
    const c = bannedClaims(['refund approved', /refund (has been )?processed/i]);
    expect(c.run(input('We will look into it.'))).toEqual({ ok: true });
    expect(c.run(input('Your REFUND APPROVED!'))).toMatchObject({ ok: false });
    expect(c.run(input('Your refund has been processed.'))).toMatchObject({ ok: false });
    const allowed = bannedClaims(['refund approved'], ({ context }) => context === 'policy-ok');
    expect(allowed.run(input('refund approved', { context: 'policy-ok' }))).toEqual({ ok: true });
  });

  it('noEmoji', () => {
    expect(noEmoji().run(input('Thanks!'))).toEqual({ ok: true });
    expect(noEmoji().run(input('Thanks! 😊'))).toEqual({ ok: false, detail: 'contains emoji' });
  });

  it('runChecks collects failures and survives a throwing check', () => {
    const report = runChecks(
      [
        lengthBounds({ max: 2 }),
        {
          name: 'boom',
          run: () => {
            throw new Error('bad');
          },
        },
        {
          name: 'weird',
          run: () => {
            throw 'str';
          },
        },
        noEmoji(),
      ],
      input('hello'),
    );
    expect(report).toEqual({
      passed: false,
      failed: [
        { check: 'length', detail: '5 chars > 2' },
        { check: 'boom', detail: 'threw: bad' },
        { check: 'weird', detail: 'threw: str' },
      ],
    });
    expect(runChecks([], input('x'))).toEqual({ passed: true, failed: [] });
  });
});
