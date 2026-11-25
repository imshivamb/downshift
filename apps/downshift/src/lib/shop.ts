/** Demo shop for the playground and, later, the demo stream. Fictional. */
export interface Product {
  name: string;
  /** Lowercase words that identify the product in a customer message. */
  keywords: string[];
  priceInr: number;
  stock: Record<string, number>;
  fit: string;
  care: string;
}

export const CATALOG: Product[] = [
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
];

export const SIZES = ['S', 'M', 'L', 'XL'] as const;
export type Size = (typeof SIZES)[number];
export type Measure = 'bust' | 'waist' | 'hip';

export const SIZE_CHART: Record<Size, Record<Measure, number>> = {
  S: { bust: 34, waist: 28, hip: 37 },
  M: { bust: 36, waist: 30, hip: 39 },
  L: { bust: 38, waist: 32, hip: 41 },
  XL: { bust: 40, waist: 34, hip: 43 },
};

/** Delivery tiers. Pune is explicitly a metro city for this shop. */
export const METRO_CITIES = [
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
];
/** Common non-metro destinations, so a named city gets a definite answer. Not exhaustive. */
export const OTHER_CITIES = [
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
];
export const DELIVERY_DAYS = { metro: '3-5', other: '5-7' } as const;

export const POLICIES = {
  shipping:
    `Dispatch in 1-2 days. Delivery ${DELIVERY_DAYS.metro} business days to metro cities ` +
    `(${METRO_CITIES.join(', ')}), ${DELIVERY_DAYS.other} business days everywhere else. ` +
    'Free shipping over ₹1,500, otherwise ₹80.',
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
};

export const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

/** Full customer-facing facts, sent to cloud calls. Internal rules live in the system prompt. */
export const SHOP_FACTS = {
  shop: 'Studio Meera, a small clothing shop on Instagram',
  catalog: CATALOG.map((p) => ({
    product: p.name,
    price: inr(p.priceInr),
    stockBySize: p.stock,
    fit: p.fit,
    care: p.care,
  })),
  sizeChartInches: SIZE_CHART,
  policies: POLICIES,
};

/** Products a message mentions. */
export function mentionedProducts(text: string): Product[] {
  const t = text.toLowerCase();
  return CATALOG.filter((p) => p.keywords.some((k) => t.includes(k)));
}

/** The delivery tier for a city named in the message, or null if none is recognised. */
export function deliveryTierOf(text: string): { city: string; tier: 'metro' | 'other' } | null {
  // Longest names first, so "New Delhi" wins over "Delhi".
  const find = (cities: string[]) =>
    [...cities]
      .sort((a, b) => b.length - a.length)
      .find((c) => new RegExp(`\\b${c.replace(/ /g, '\\s+')}\\b`, 'i').test(text));
  const metro = find(METRO_CITIES);
  if (metro) return { city: metro, tier: 'metro' };
  const other = find(OTHER_CITIES);
  return other ? { city: other, tier: 'other' } : null;
}
