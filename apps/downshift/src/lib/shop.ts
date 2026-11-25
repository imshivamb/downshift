/** Demo shop for the playground and, later, the demo stream. Fictional. */
export interface Product {
  name: string;
  /** Lowercase words that identify the product in a customer message. */
  keywords: string[];
  priceInr: number;
  stock: Record<string, number>;
}

export const CATALOG: Product[] = [
  {
    name: 'Indigo Block-Print Kurta',
    keywords: ['indigo', 'block-print', 'block print', 'kurta'],
    priceInr: 1299,
    stock: { S: 4, M: 3, L: 6, XL: 0 },
  },
  {
    name: 'Cotton Palazzo Set',
    keywords: ['palazzo'],
    priceInr: 1850,
    stock: { S: 2, M: 5, L: 3, XL: 1 },
  },
  {
    name: 'Mul Cotton Dupatta',
    keywords: ['dupatta'],
    priceInr: 499,
    stock: { 'Free size': 12 },
  },
  {
    name: 'Chanderi Anarkali',
    keywords: ['anarkali', 'chanderi'],
    priceInr: 2499,
    stock: { S: 1, M: 0, L: 2 },
  },
];

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

export const SHOP_FACTS = {
  shop: 'Studio Meera, a small clothing shop on Instagram',
  catalog: CATALOG.map((p) => ({
    product: p.name,
    price: inr(p.priceInr),
    stockBySize: p.stock,
  })),
  policies: {
    shipping:
      'Dispatch in 1-2 days. Delivery 3-5 business days to metro cities, 5-7 elsewhere. ' +
      'Free shipping over ₹1,500, otherwise ₹80.',
    returns:
      'Returns within 7 days of delivery, unused with tags. Size exchanges are free. ' +
      'Refunds go to the original payment method 5-7 days after the returned item is inspected. ' +
      'Damaged or defective items: send photos within 48 hours; we replace or refund after review. ' +
      'Only Meera approves refunds; never promise one.',
    payment: 'UPI, cards, or cash on delivery (₹50 extra).',
    orders: 'Orders cannot be changed after dispatch.',
  },
  tone: 'Warm, short, polite. Use the customer’s language style. Sign off as "Team Studio Meera".',
};

/** Products a message mentions. */
export function mentionedProducts(text: string): Product[] {
  const t = text.toLowerCase();
  return CATALOG.filter((p) => p.keywords.some((k) => t.includes(k)));
}
