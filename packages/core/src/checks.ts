import { parseJsonLoose, validateSchema, type JsonSchema } from './schema';
import type { Check, CheckInput, CheckReport } from './types';

/** Output must be JSON matching the schema. Added automatically for tasks with a schema. */
export function schemaValid(schema: JsonSchema): Check {
  return {
    name: 'schema',
    run({ text }) {
      const parsed = parseJsonLoose(text);
      if (!parsed.ok) return { ok: false, detail: 'not JSON' };
      const errors = validateSchema(schema, parsed.value);
      return errors.length ? { ok: false, detail: errors.join('; ') } : { ok: true };
    },
  };
}

/** Output length in characters must be within bounds. */
export function lengthBounds({ min = 1, max = Infinity }: { min?: number; max?: number }): Check {
  return {
    name: 'length',
    run({ text }) {
      const n = text.trim().length;
      if (n < min) return { ok: false, detail: `${n} chars < ${min}` };
      if (n > max) return { ok: false, detail: `${n} chars > ${max}` };
      return { ok: true };
    },
  };
}

/**
 * Every fact must appear in the output (case-insensitive). Facts can depend on the
 * request, e.g. the catalog price of the product the customer asked about.
 */
export function requiredFacts(facts: string[] | ((input: CheckInput) => string[])): Check {
  return {
    name: 'required-facts',
    run(input) {
      const list = typeof facts === 'function' ? facts(input) : facts;
      const haystack = input.text.toLowerCase();
      const missing = list.filter((f) => !haystack.includes(f.toLowerCase()));
      return missing.length
        ? { ok: false, detail: `missing: ${missing.join(', ')}` }
        : { ok: true };
    },
  };
}

/**
 * Output must not make any of these claims, e.g. "refund approved" when only a person
 * can approve refunds. `unless` lets a request allow them (e.g. policy says yes).
 */
export function bannedClaims(
  patterns: (string | RegExp)[],
  unless?: (input: CheckInput) => boolean,
): Check {
  return {
    name: 'banned-claims',
    run(input) {
      if (unless?.(input)) return { ok: true };
      const hit = patterns.find((p) =>
        typeof p === 'string'
          ? input.text.toLowerCase().includes(p.toLowerCase())
          : p.test(input.text),
      );
      return hit ? { ok: false, detail: `claims: ${String(hit)}` } : { ok: true };
    },
  };
}

const EMOJI = /\p{Extended_Pictographic}/u;

/** Output must not contain emoji. */
export function noEmoji(): Check {
  return {
    name: 'no-emoji',
    run: ({ text }) => (EMOJI.test(text) ? { ok: false, detail: 'contains emoji' } : { ok: true }),
  };
}

const NUMBER = /\d+(?:[.,]\d+)*/g;
const normalizeNumber = (n: string) => n.replace(/,/g, '').replace(/\.0+$/, '');
const numbersIn = (text: string) => new Set((text.match(NUMBER) ?? []).map(normalizeNumber));

/**
 * Every number in the answer (prices, counts, days, sizes) must appear as a number in the
 * facts the model saw or in the customer's message. Catches invented stock counts, prices
 * and dates. List markers ("1. ", "2) ") at a line start or after a sentence are ignored.
 */
export function groundedNumbers(): Check {
  return {
    name: 'grounded-numbers',
    run({ text, input, facts }) {
      const allowed = numbersIn(`${input}\n${facts ?? ''}`);
      // List markers at a line start or right after a sentence ("... done. 2. Next").
      const body = text.replace(/(^|[.!?:]\s+)\d{1,2}[.)]\s+/gm, '$1');
      const invented = [...numbersIn(body)].filter((n) => !allowed.has(n));
      return invented.length
        ? { ok: false, detail: `not in facts or message: ${invented.join(', ')}` }
        : { ok: true };
    },
  };
}

/** Phrases that mean the model is talking about its prompt rather than to the customer. */
export const META_LEAK_PATTERNS: RegExp[] = [
  /\bthe facts\b/i,
  /\bnot covered (here|above|below)\b/i,
  /\b(don['\u2019]t|do not|doesn['\u2019]t|does not) cover\b/i,
  /\b(the|these|my) (instructions|rules)\b/i,
  /\bthe (context|information) (given|provided|above|below)\b/i,
  /\bas an ai\b/i,
];

/** The answer must not echo prompt instructions or talk about its own inputs. */
export function noMetaLeak(patterns: RegExp[] = META_LEAK_PATTERNS): Check {
  return {
    name: 'meta-leak',
    run({ text }) {
      const hit = patterns.map((p) => p.exec(text)?.[0]).find(Boolean);
      return hit ? { ok: false, detail: `echoes instructions: "${hit}"` } : { ok: true };
    },
  };
}

/** Runs every check. A check that throws counts as a failure, not a crash. */
export function runChecks(checks: Check[], input: CheckInput): CheckReport {
  const failed: CheckReport['failed'] = [];
  for (const check of checks) {
    try {
      const r = check.run(input);
      if (!r.ok) failed.push({ check: check.name, detail: r.detail });
    } catch (e) {
      failed.push({
        check: check.name,
        detail: `threw: ${e instanceof Error ? e.message : String(e)}`,
      });
    }
  }
  return { passed: failed.length === 0, failed };
}
