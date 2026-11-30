/**
 * The shop brain: catalog, size chart, delivery tiers, policies and voice. The demo shop
 * (Studio Meera, fictional) is the default; a seller can edit it, and the edited profile
 * lives in IndexedDB. Everything that reads shop data goes through getShop(), so prompts,
 * the retriever and the checks always use the current profile.
 */
export interface Product {
  name: string;
  /** Lowercase words that identify the product in a customer message. */
  keywords: string[];
  priceInr: number;
  stock: Record<string, number>;
  fit: string;
  care: string;
}

export const SIZES = ['S', 'M', 'L', 'XL'] as const;
export type Size = (typeof SIZES)[number];
export type Measure = 'bust' | 'waist' | 'hip';
export type SizeChart = Record<Size, Record<Measure, number>>;

export type Tone = 'friendly' | 'formal' | 'short';

export interface Policies {
  /** Dispatch and shipping charges. Delivery times come from `deliveryDays`. */
  shipping: string;
  returns: string;
  damaged: string;
  payment: string;
  contact: string;
  orders: string;
}

export interface ShopProfile {
  name: string;
  /** One line about the shop, e.g. "a small clothing shop on Instagram". */
  about: string;
  signOff: string;
  tone: Tone;
  catalog: Product[];
  sizeChart: SizeChart;
  metroCities: string[];
  /** Common non-metro destinations, so a named city gets a definite answer. */
  otherCities: string[];
  /** Business days, as ranges like "3-5". */
  deliveryDays: { metro: string; other: string };
  policies: Policies;
  /**
   * Messages with a phone number, email or postal address are answered on this laptop
   * only, never sent to the cloud. Missing on profiles saved before it existed (= on).
   */
  keepPersonalOnDevice?: boolean;
}

export const DEMO_SHOP: ShopProfile = {
  name: 'Studio Meera',
  about: 'a small clothing shop on Instagram',
  signOff: 'Team Studio Meera',
  tone: 'friendly',
  catalog: [
    {
      name: 'Indigo Block-Print Kurta',
      keywords: ['indigo', 'block-print', 'block print', 'kurta'],
      priceInr: 1299,
      stock: { S: 4, M: 3, L: 6, XL: 0 },
      fit: 'Relaxed fit. Take your usual size.',
      care:
        'Natural indigo dye: a little colour release in the first 2-3 washes is normal. ' +
        'Hand wash cold, separately, with mild detergent; dry inside out in shade. ' +
        'Washed this way the colour stays rich.',
    },
    {
      name: 'Cotton Palazzo Set',
      keywords: ['palazzo'],
      priceInr: 1850,
      stock: { S: 2, M: 5, L: 3, XL: 1 },
      fit: 'Elasticated waist with drawstring. Take your usual size.',
      care: 'Machine wash cold on a gentle cycle with similar colours. Does not fade.',
    },
    {
      name: 'Mul Cotton Dupatta',
      keywords: ['dupatta'],
      priceInr: 499,
      stock: { 'Free size': 12 },
      fit: 'Free size, 2.25 m long.',
      care: 'Hand wash cold; do not wring.',
    },
    {
      name: 'Chanderi Anarkali',
      keywords: ['anarkali', 'chanderi'],
      priceInr: 2499,
      stock: { S: 1, M: 0, L: 2 },
      fit: 'Fitted bodice: if you are between sizes, size up.',
      care:
        'Dry clean the first time. After that, gentle hand wash cold, no bleach; ' +
        'iron on low. Colour holds well with this care.',
    },
  ],
  sizeChart: {
    S: { bust: 34, waist: 28, hip: 37 },
    M: { bust: 36, waist: 30, hip: 39 },
    L: { bust: 38, waist: 32, hip: 41 },
    XL: { bust: 40, waist: 34, hip: 43 },
  },
  // Pune is explicitly a metro city for this shop.
  metroCities: [
    'Mumbai',
    'Delhi',
    'New Delhi',
    'Gurugram',
    'Noida',
    'Bengaluru',
    'Bangalore',
    'Chennai',
    'Kolkata',
    'Hyderabad',
    'Pune',
    'Ahmedabad',
  ],
  otherCities: [
    'Jaipur',
    'Lucknow',
    'Indore',
    'Nagpur',
    'Surat',
    'Bhopal',
    'Chandigarh',
    'Kochi',
    'Coimbatore',
    'Patna',
    'Guwahati',
    'Mysuru',
    'Nashik',
    'Vadodara',
  ],
  deliveryDays: { metro: '3-5', other: '5-7' },
  policies: {
    shipping: 'Dispatch in 1-2 days. Free shipping over ₹1,500, otherwise ₹80.',
    returns:
      'Returns within 7 days of delivery, unused with tags. Size exchanges are free. ' +
      'Refunds go to the original payment method 5-7 days after the returned item is inspected.',
    damaged:
      'Damaged or defective items: send photos within 48 hours of delivery and the team ' +
      'will review and get back to you.',
    payment: 'UPI, cards, or cash on delivery (₹50 extra).',
    contact:
      'Support is by Instagram DM or email (hello@studiomeera.example). There is no phone line.',
    orders: 'Orders cannot be changed after dispatch.',
  },
};

let active: ShopProfile = DEMO_SHOP;

/** The shop profile every prompt, retriever and check reads. */
export const getShop = (): ShopProfile => active;
export function setShop(shop: ShopProfile) {
  active = shop;
}

// Demo-shop shorthands, used by tests and the dev playground.
export const CATALOG = DEMO_SHOP.catalog;
export const SIZE_CHART = DEMO_SHOP.sizeChart;

export const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

/** Both delivery tiers in one sentence. */
export function deliverySentence(shop: ShopProfile = getShop()): string {
  return (
    `Delivery ${shop.deliveryDays.metro} business days to metro cities ` +
    `(${shop.metroCities.join(', ')}), ${shop.deliveryDays.other} business days everywhere else.`
  );
}

/** Full customer-facing facts, sent to cloud calls. Internal rules live in the system prompt. */
export function shopFacts(shop: ShopProfile = getShop()) {
  return {
    shop: `${shop.name}, ${shop.about}`,
    catalog: shop.catalog.map((p) => ({
      product: p.name,
      price: inr(p.priceInr),
      stockBySize: p.stock,
      fit: p.fit,
      care: p.care,
    })),
    sizeChartInches: shop.sizeChart,
    policies: { ...shop.policies, delivery: deliverySentence(shop) },
  };
}

/** Products a message mentions. */
export function mentionedProducts(text: string): Product[] {
  const t = text.toLowerCase();
  return getShop().catalog.filter((p) => p.keywords.some((k) => k && t.includes(k)));
}

/** The delivery tier for a city named in the message, or null if none is recognised. */
export function deliveryTierOf(text: string): { city: string; tier: 'metro' | 'other' } | null {
  const shop = getShop();
  // Longest names first, so "New Delhi" wins over "Delhi".
  const find = (cities: string[]) =>
    [...cities]
      .filter((c) => c.trim())
      .sort((a, b) => b.length - a.length)
      .find((c) => new RegExp(`\\b${escape(c.trim()).replace(/ +/g, '\\s+')}\\b`, 'i').test(text));
  const metro = find(shop.metroCities);
  if (metro) return { city: metro, tier: 'metro' };
  const other = find(shop.otherCities);
  return other ? { city: other, tier: 'other' } : null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const STOP_WORDS = new Set(['the', 'and', 'with', 'set', 'for', 'new']);

/** Match words for a product name, for imported products without explicit keywords. */
export function keywordsFor(name: string): string[] {
  return [
    ...new Set(
      name
        .toLowerCase()
        .split(/[^\p{L}\p{N}-]+/u)
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w)),
    ),
  ];
}
