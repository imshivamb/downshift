import {
  bannedClaims,
  lengthBounds,
  noEmoji,
  PLAIN_TEXT_RULES,
  type Check,
  type TaskDefinition,
} from '@imshivamb/downshift';
import { mentionedProducts } from './shop';

const REPLY_SYSTEM = [
  'You write replies to customer messages for a small online clothing shop.',
  'Use only the facts in the context: catalog, stock, prices and policies. ' +
    'If a fact is not in the context, say you will check and get back to them.',
  'Keep it under 80 words unless the customer asked several questions.',
  PLAIN_TEXT_RULES,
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

const noRefundPromise = bannedClaims([
  /refund (has been |is |was )?(approved|processed|initiated|issued)/i,
  /\b(we|i)('ve| have| will)? (approve|process|issue)d? (a |your |the )?(full )?refund/i,
]);

const REPLY_CHECKS = [
  lengthBounds({ min: 20, max: 1200 }),
  noEmoji(),
  catalogPrice,
  noRefundPromise,
];

export const TASKS = {
  reply: { system: REPLY_SYSTEM, checks: REPLY_CHECKS },
  replyPrivate: {
    name: 'reply',
    system: REPLY_SYSTEM,
    checks: REPLY_CHECKS,
    privacy: 'device-only',
  },
  replyCloud: { name: 'reply', system: REPLY_SYSTEM, checks: REPLY_CHECKS, route: 'cloud' },
} satisfies Record<string, TaskDefinition>;

export type TaskName = keyof typeof TASKS;

export const SELLER_INTENTS = [
  'stock',
  'size',
  'price',
  'delivery',
  'order_status',
  'return_refund',
  'complaint',
  'custom_order',
  'spam',
  'other',
] as const;
