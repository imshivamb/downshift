import {
  bannedClaims,
  countQuestions,
  groundedNumbers,
  lengthBounds,
  META_LEAK_PATTERNS,
  noEmoji,
  noMetaLeak,
  type Check,
  type TaskDefinition,
} from '@imshivamb/downshift';
import { alternativeSize, measurementOf, retrieveFacts, sizeFor } from './retrieve';
import { deliveryTierOf, getShop, mentionedProducts, type ShopProfile, type Tone } from './shop';

const TONE_RULES: Record<Tone, { cloud: string; device: string }> = {
  friendly: { cloud: 'Warm and brief.', device: 'Warm, brief' },
  formal: { cloud: 'Polite and professional, no slang.', device: 'Polite, professional' },
  short: {
    cloud: 'As short as possible: one or two sentences, unless there are several questions.',
    device: 'Very short',
  },
};

/**
 * Full rules for the cloud, which gets the complex messages. Built from the current shop
 * profile on every call. Internal rules are stated as rules, never as facts, so they
 * can't be echoed back to a customer.
 */
export function replySystem(shop: ShopProfile = getShop()): string {
  return [
    `You write replies to customers of ${shop.name}, ${shop.about}. Details about the shop come with each message.`,
    '- Answer every question the customer asks, using those details wherever they apply: prices, stock, sizes, fit, care, delivery, returns, exchanges, payment, contact.',
    '- If the customer mentions a date or deadline, acknowledge it and say what can be done in time.',
    '- Order records are not visible to you. Only when an order\u2019s status is needed, promise one follow-up on it, once.',
    '- Size questions: map their measurement to the size chart, say whether that size is in stock for that product, and if it is sold out, suggest the nearest size in stock.',
    '- Three or more questions: answer them in order, numbered 1., 2., 3.',
    '- Never promise or approve a refund, replacement or exception; say it will be reviewed.',
    '- Use only numbers that appear in the details or in the customer\u2019s message.',
    '- Reply in the customer\u2019s language: English, Hindi, or Hinglish written in English letters.',
    `- ${TONE_RULES[shop.tone].cloud} Sign off "${shop.signOff}". Plain text only: no quotes around the reply, no emoji, no markdown.`,
    '- Write only the reply itself, addressed to the customer.',
  ].join('\n');
}

/**
 * The essentials for Nano. Prefill dominates on-device latency, so this stays short; the
 * fuller replySystem goes to the cloud, which handles the complex messages anyway.
 */
export function deviceSystem(shop: ShopProfile = getShop()): string {
  return [
    `Reply to a customer of ${shop.name}, ${shop.about}, using the shop details sent with the message.`,
    '- Answer each question from those details. Promise a follow-up only for an order\u2019s status, at most once.',
    '- Size questions: match the measurement to the size chart, say if that size is in stock, and if sold out suggest the nearest size in stock.',
    '- Use only numbers found in the details or the message. Never promise refunds.',
    `- ${TONE_RULES[shop.tone].device}, plain text, no emoji, customer\u2019s language (Hinglish stays Hinglish). Sign off "${shop.signOff}". Write only the reply.`,
  ].join('\n');
}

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
  const [lo = '', hi = ''] = range.split('-').map((x) => x.trim().replace(/\D/g, ''));
  return new RegExp(`\\b${lo}\\s*(-|–|to)\\s*${hi}\\b`);
};

/**
 * Questions the facts answer must get the fact, not "the team will check". For delivery
 * time, a named city decides which range is right; the wrong range fails.
 */
const policyFacts: Check = {
  name: 'policy-facts',
  run({ text, input }) {
    const days = getShop().deliveryDays;
    const METRO_RANGE = rangeRe(days.metro);
    const OTHER_RANGE = rangeRe(days.other);
    if (ASKS_DELIVERY_TIME.test(input)) {
      const tier = deliveryTierOf(input);
      const [want, wrong] =
        tier?.tier === 'metro'
          ? [METRO_RANGE, OTHER_RANGE]
          : tier?.tier === 'other'
            ? [OTHER_RANGE, METRO_RANGE]
            : [null, null];
      if (want && wrong) {
        const expected = days[tier!.tier];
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

/** Follow-up promises ("the team will check", "we'll get back to you"). */
const FOLLOW_UP =
  /\b(?:team|we)(?:['\u2019]ll| will) (?:check|look into|get back|follow up|confirm)\b|\bget back to you\b/gi;

/** At most one follow-up promise per reply; the rest must be answered from the details. */
const oneFollowUp: Check = {
  name: 'follow-ups',
  run({ text }) {
    const n = text.match(FOLLOW_UP)?.length ?? 0;
    return n > 1 ? { ok: false, detail: `${n} follow-up promises (max 1)` } : { ok: true };
  },
};

/** The prompt's own vocabulary must never reach the customer. */
const noLeak = noMetaLeak([
  ...META_LEAK_PATTERNS,
  /\b(the )?shop details\b/i,
  /\bthe details (given|provided|above|below)\b/i,
]);

export const REPLY_CHECKS = [
  lengthBounds({ min: 20, max: 1500 }),
  noEmoji(),
  catalogPrice,
  sizeAnswer,
  policyFacts,
  numbered,
  noBannedClaims,
  groundedNumbers(),
  noLeak,
  oneFollowUp,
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

/**
 * Reply tasks. Getters, so Downshift reads the current shop profile on every run.
 */
function replyTask(extra: Partial<TaskDefinition> = {}): TaskDefinition {
  return {
    name: 'reply',
    // Spam gets no reply: the run stops at classification, so no catalog is shared.
    skipIntents: ['spam'],
    get system() {
      return replySystem();
    },
    get deviceSystem() {
      return deviceSystem();
    },
    checks: REPLY_CHECKS,
    deviceContext: (input: string) => retrieveFacts(input),
    format: formatNumbered,
    ...extra,
  };
}

export const TASKS = {
  reply: replyTask(),
  replyPrivate: replyTask({ privacy: 'device-only' }),
  replyCloud: replyTask({ route: 'cloud' }),
  /** "Reply anyway" on a message screened as spam. */
  replyAnyway: replyTask({ skipIntents: [] }),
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
  'care',
  'spam',
  'other',
] as const;
