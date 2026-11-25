import { afterEach, describe, expect, it } from 'vitest';
import { retrieveFacts } from './retrieve';
import { DEMO_SHOP, setShop } from './shop';
import { REPLY_CHECKS, TASKS } from './tasks';

afterEach(() => setShop(DEMO_SHOP));

describe('an edited shop applies to the next reply', () => {
  it('prompts use the shop name, sign-off and tone', () => {
    setShop({ ...DEMO_SHOP, name: 'Kala Threads', signOff: 'Love, Kala', tone: 'formal' });
    expect(TASKS.reply.system).toContain('customers of Kala Threads');
    expect(TASKS.reply.system).toContain('Sign off "Love, Kala"');
    expect(TASKS.reply.system).toContain('Polite and professional');
    expect(TASKS.replyCloud.deviceSystem).toContain('Kala Threads');
  });

  it('retriever and checks use the edited catalog and delivery days', () => {
    setShop({
      ...DEMO_SHOP,
      catalog: [{ ...DEMO_SHOP.catalog[0]!, priceInr: 1499 }],
      deliveryDays: { metro: '2-3', other: '4-6' },
    });
    const q = 'How much is the indigo kurta and when will it reach Pune?';
    expect(retrieveFacts(q)).toContain('₹1,499');
    expect(retrieveFacts(q)).toContain('Delivery to Pune (metro city): 2-3 business days.');
    const failing = (text: string) =>
      REPLY_CHECKS.filter(
        (c) => !c.run({ text, input: q, facts: retrieveFacts(q), task: 'reply' }).ok,
      ).map((c) => c.name);
    expect(failing('It is ₹1,499 and reaches Pune in 2-3 business days.')).toEqual([]);
    expect(failing('It is ₹1,299 and reaches Pune in 3-5 business days.')).toContain(
      'policy-facts',
    );
  });
});
