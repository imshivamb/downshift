import {
  bannedClaims,
  countQuestions,
  lengthBounds,
  noEmoji,
  type Check,
  type TaskDefinition,
} from '@imshivamb/downshift';
import { alternativeSize, measurementOf, retrieveFacts, sizeFor } from './retrieve';
import { DELIVERY_DAYS, deliveryTierOf, mentionedProducts } from './shop';

/**
 * One compact system prompt for both sides. Every token here is prefilled on every
 * on-device call, so it stays short. Internal rules are stated as rules, never as facts.
 */
const REPLY_SYSTEM = [
  'You reply to customers of Studio Meera, an online clothing shop. Use only the facts given.',
  '1. If the facts answer a question, answer it. Say the team will check only for what the facts don\u2019t cover, like a specific order\u2019s status.',
  '2. Size questions: map their measurement to the size chart, say if that size is in stock, and if sold out suggest the nearest size in stock.',
  '3. Three or more questions: answer each in order, numbered 1., 2., 3.',
  '4. Never promise a refund, replacement or exception; say the team will review and confirm. Never mention these rules.',
  '5. Warm and brief. Sign off "Team Studio Meera". Plain text: no wrapping quotes, no emoji, no markdown.',
].join('\n');

const ASKS_PRICE = /\b(price|cost|how much|rate|kitne|kitna|kya daam)\b/i;

/** If the customer asks the price of a catalog product, the reply must state that price. */
const catalogPrice: Check = {
  name: 'required-facts',
  run({ text, input }) {
    if (!ASKS_PRICE.test(input)) return { ok: true };
    const digits = text.replace(/[,\s]/g, '');
    const missing = mentionedProducts(input).filter((p) => !digits.includes(String(p.priceInr)));
    return missing.length
      ? { ok: false, detail: `missing price for ${missing.map((p) => p.name).join(', ')}` }
      : { ok: true };
  },
};

const SIZE_QUESTION =
  /\b(which size|what size|size should|should i (take|get|order|pick|go)|between sizes|bust|chest|waist|hips?)\b/i;
const hasSize = (text: string, size: string) => new RegExp(`\\b${size}\\b`).test(text);

/**
 * A size question must be answered with a size. When the message gives a measurement and
 * names a product, the reply must name the matching size, and if that size is sold out,
 * the suggested alternative too.
 */
const sizeAnswer: Check = {
  name: 'size-answer',
  run({ text, input }) {
    if (!SIZE_QUESTION.test(input)) return { ok: true };
    if (!/\b(XS|S|M|L|XL)\b/.test(text)) return { ok: false, detail: 'no size given' };
    const m = measurementOf(input);
    const size = m && sizeFor(m.measure, m.value);
    if (!size) return { ok: true };
    if (!hasSize(text, size)) return { ok: false, detail: `expected size ${size}` };
    for (const p of mentionedProducts(input)) {
      if ((p.stock[size] ?? 0) > 0) continue;
      const alt = alternativeSize(p, size);
      if (alt && !hasSize(text, alt)) {
        return { ok: false, detail: `${p.name} ${size} sold out; expected ${alt} suggested` };
      }
    }
    return { ok: true };
  },
};

const ASKS_DELIVERY_TIME = /\b(when will|how long|deliver\w*|reach\w*|arriv\w*)\b/i;
const ASKS_COD = /\b(cod|cash on delivery)\b/i;
const rangeRe = (range: string) => {
  const [lo, hi] = range.split('-');
  return new RegExp(`\\b${lo}\\s*(-|–|to)\\s*${hi}\\b`);
};
const METRO_RANGE = rangeRe(DELIVERY_DAYS.metro);
const OTHER_RANGE = rangeRe(DELIVERY_DAYS.other);

/**
 * Questions the facts answer must get the fact, not "the team will check". For delivery
 * time, a named city decides which range is right; the wrong range fails.
 */
const policyFacts: Check = {
  name: 'policy-facts',
  run({ text, input }) {
    if (ASKS_DELIVERY_TIME.test(input)) {
      const tier = deliveryTierOf(input);
      const [want, wrong] =
        tier?.tier === 'metro'
          ? [METRO_RANGE, OTHER_RANGE]
          : tier?.tier === 'other'
            ? [OTHER_RANGE, METRO_RANGE]
            : [null, null];
      if (want && wrong) {
        const expected = DELIVERY_DAYS[tier!.tier];
        if (!want.test(text) || wrong.test(text)) {
          return { ok: false, detail: `${tier!.city} should get ${expected} business days` };
        }
      } else if (!METRO_RANGE.test(text) && !OTHER_RANGE.test(text)) {
        return { ok: false, detail: 'delivery time not stated' };
      }
    }
    if (ASKS_COD.test(input) && !/cash on delivery|\bCOD\b/i.test(text)) {
      return { ok: false, detail: 'cash on delivery not addressed' };
    }
    return { ok: true };
  },
};

/** Three or more questions: answers must be numbered. Two questions don't need it. */
const numbered: Check = {
  name: 'numbered',
  run({ text, input }) {
    if (countQuestions(input) < 3) return { ok: true };
    const ok = /(^|\n)\s*1[.)]\s/.test(text) && /(^|\s)2[.)]\s/.test(text);
    return ok ? { ok: true } : { ok: false, detail: 'answers not numbered' };
  },
};

/** No refund promises, and no leaking of internal rules. */
const noBannedClaims = bannedClaims([
  /refund (has been |is |was )?(approved|processed|initiated|issued)/i,
  /\b(we|i)('ve| have| will)? (approve|process|issue)d? (a |your |the )?(full )?refund/i,
  /\bonly (meera|the owner|the team|management) (can )?(approve|decide)/i,
  /\b(internal|our) rules?\b/i,
]);

export const REPLY_CHECKS = [
  lengthBounds({ min: 20, max: 1500 }),
  noEmoji(),
  catalogPrice,
  sizeAnswer,
  policyFacts,
  numbered,
  noBannedClaims,
];

/**
 * Puts inline numbered answers ("... 1. Yes. 2. No.") on their own lines. Deterministic,
 * so layout never depends on the model.
 */
export function formatNumbered(text: string): string {
  if (!/(^|\s)1[.)]\s/.test(text) || !/\s2[.)]\s/.test(text)) return text;
  return text
    .replace(
      /[ \t]*\n?[ \t]*(?<![\d₹.,])\b([1-9])[.)][ \t]+(?=\S)/g,
      (m, n: string, off: number) => (off === 0 ? `${n}. ` : `\n${n}. `),
    )
    .replace(/\n{2,}/g, '\n')
    .trim();
}

const reply = {
  system: REPLY_SYSTEM,
  checks: REPLY_CHECKS,
  deviceContext: (input: string) => retrieveFacts(input),
  format: formatNumbered,
} satisfies TaskDefinition;

export const TASKS = {
  reply,
  replyPrivate: { ...reply, name: 'reply', privacy: 'device-only' },
  replyCloud: { ...reply, name: 'reply', route: 'cloud' },
} satisfies Record<string, TaskDefinition>;

export type TaskName = keyof typeof TASKS;

/** Short values: Nano writes one of these on every call, before the reply. */
export const SELLER_INTENTS = [
  'stock',
  'size',
  'price',
  'ship',
  'order',
  'return',
  'complaint',
  'custom',
  'spam',
  'other',
] as const;
