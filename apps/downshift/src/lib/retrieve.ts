import {
  deliveryTierOf,
  getShop,
  inr,
  mentionedProducts,
  SIZES,
  type Measure,
  type Product,
  type Size,
} from './shop';

/**
 * Tiny local retriever for on-device calls. On-device latency is dominated by prompt
 * prefill, so instead of the whole shop brain, Nano gets only the product rows the
 * message mentions and the policy lines its topics need. Cloud calls keep the full facts.
 */

export type Topic =
  'sizing' | 'care' | 'shipping' | 'payment' | 'returns' | 'damaged' | 'orders' | 'contact';

const TOPICS: Record<Topic, RegExp> = {
  sizing:
    /\b(which size|what size|size (should|chart)|should i (take|get|order|pick|go)|between sizes|fits?|fitting|bust|chest|waist|hips?|measure\w*|inch\w*)\b/i,
  care: /\b(wash\w*|fade\w*|shrink\w*|bleed\w*|care|dry ?clean\w*|iron\w*|dhul\w*)\b|colou?r (run|stay)/i,
  shipping:
    /\b(deliver\w*|ship\w*|dispatch\w*|reach\w*|arriv\w*|courier|track\w*|how long|when will|kab)\b/i,
  payment: /\b(cod|cash on delivery|upi|cards?|pay\w*)\b/i,
  returns: /\b(return\w*|exchang\w*|refund\w*|replace\w*|money back)\b/i,
  damaged:
    /\b(damag\w*|defect\w*|torn|tear|stitch\w*|silai|holes?|faulty|broken)\b|wrong (size|item|colou?r)|different from the photo/i,
  orders: /\b(cancel\w*|modify|change (my|the) order|add (a |an |the )?\w+ to)\b/i,
  contact: /\b(call|phone|ring|whatsapp|contact|e-?mail|speak (to|with)|talk (to|with)|someone)\b/i,
};

export function topicsOf(input: string): Topic[] {
  return (Object.keys(TOPICS) as Topic[]).filter((t) => TOPICS[t].test(input));
}

/**
 * In-stock / sold-out per size, without unit counts: Nano tends to turn counts into
 * claims like "we have 3 in stock". Cloud calls still get the counts.
 */
function stockLine(p: Product): string {
  const sizes = Object.entries(p.stock);
  const inStock = sizes.filter(([, n]) => n > 0).map(([s]) => s);
  const soldOut = sizes.filter(([, n]) => n <= 0).map(([s]) => s);
  return [
    inStock.length ? `In stock: ${inStock.join(', ')}.` : '',
    soldOut.length ? `Sold out: ${soldOut.join(', ')}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function productLine(p: Product, topics: Topic[]): string {
  let line = `- ${p.name}: ${inr(p.priceInr)}. ${stockLine(p)}`;
  if (topics.includes('sizing')) line += ` Fit: ${p.fit}`;
  if (topics.includes('care')) line += ` Care: ${p.care}`;
  return line;
}

const sizeChartLine = () => {
  const chart = getShop().sizeChart;
  return (
    'Size chart (bust/waist/hip, inches): ' +
    SIZES.map((s) => `${s} ${chart[s].bust}/${chart[s].waist}/${chart[s].hip}`).join(', ') +
    '.'
  );
};

/** Compact facts for one message. */
export function retrieveFacts(input: string): string {
  const shop = getShop();
  const policies = shop.policies;
  const topics = topicsOf(input);
  const products = mentionedProducts(input);
  const lines: string[] = [];

  if (products.length) {
    lines.push('Products:', ...products.map((p) => productLine(p, topics)));
  } else {
    // Nothing named: a one-line catalog so the reply can still point somewhere.
    lines.push(`Products: ${shop.catalog.map((p) => `${p.name} ${inr(p.priceInr)}`).join('; ')}.`);
  }
  if (topics.includes('sizing')) lines.push(sizeChartLine());
  if (topics.includes('shipping')) lines.push(shippingLine(input));
  if (topics.includes('payment')) lines.push(`Payment: ${policies.payment}`);
  if (topics.includes('returns')) lines.push(`Returns: ${policies.returns}`);
  if (topics.includes('damaged')) lines.push(`Damaged items: ${policies.damaged}`);
  if (topics.includes('orders')) lines.push(`Orders: ${policies.orders}`);
  if (topics.includes('contact')) lines.push(`Contact: ${policies.contact}`);
  return lines.join('\n');
}

/**
 * When the message names a city, state its delivery time outright instead of making the
 * model work out whether it's a metro. Otherwise give both tiers.
 */
function shippingLine(input: string): string {
  const shop = getShop();
  const days = shop.deliveryDays;
  const t = deliveryTierOf(input);
  if (!t) {
    return (
      `Shipping: ${shop.policies.shipping} Delivery ${days.metro} business days to metro ` +
      `cities, ${days.other} elsewhere.`
    );
  }
  const label = t.tier === 'metro' ? 'metro city' : 'non-metro city';
  return (
    `Shipping: ${shop.policies.shipping} Delivery to ${t.city} (${label}): ` +
    `${days[t.tier]} business days.`
  );
}

// --- Size logic, shared with the size-answer check. ---

const MEASURE_ALIASES: Record<string, Measure> = {
  bust: 'bust',
  chest: 'bust',
  waist: 'waist',
  hip: 'hip',
  hips: 'hip',
};

/** A body measurement stated in the message, e.g. "36 bust" or "waist is 30". */
export function measurementOf(input: string): { measure: Measure; value: number } | null {
  const m =
    /(\d{2}(?:\.\d)?)\s*(?:"|in(?:ch(?:es)?)?)?\s*(bust|chest|waist|hips?)\b/i.exec(input) ??
    /\b(bust|chest|waist|hips?)\s*(?:is|of|size|:|-)?\s*(\d{2}(?:\.\d)?)/i.exec(input);
  if (!m) return null;
  const [value, word] = /\d/.test(m[1]!) ? [m[1]!, m[2]!] : [m[2]!, m[1]!];
  return { measure: MEASURE_ALIASES[word.toLowerCase()]!, value: Number(value) };
}

/** Smallest size whose chart measurement fits the customer's. */
export function sizeFor(measure: Measure, value: number): Size | null {
  const chart = getShop().sizeChart;
  return SIZES.find((s) => chart[s][measure] >= value) ?? null;
}

/** The size to suggest when `size` is sold out: next larger in stock, else next smaller. */
export function alternativeSize(p: Product, size: Size): Size | null {
  const i = SIZES.indexOf(size);
  const inStock = (s: Size) => (p.stock[s] ?? 0) > 0;
  return SIZES.slice(i + 1).find(inStock) ?? [...SIZES.slice(0, i)].reverse().find(inStock) ?? null;
}
