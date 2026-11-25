import { describe, expect, it } from 'vitest';
import {
  buildMergedRequest,
  DRAFT_RULES,
  estimateTokens,
  formatPrompt,
} from '@imshivamb/downshift';
import { PRESETS } from '../dev/presets';
import { alternativeSize, measurementOf, retrieveFacts, sizeFor, topicsOf } from './retrieve';
import { CATALOG, deliveryTierOf, shopFacts } from './shop';
import { formatNumbered, REPLY_CHECKS, SELLER_INTENTS, TASKS } from './tasks';

const preset = (label: string) => PRESETS.find((p) => p.label === label)!.text;

/** Estimated input of the merged on-device call for a message, system prompt included. */
const deviceTokens = (input: string) => {
  const req = buildMergedRequest(
    { system: TASKS.reply.deviceSystem ?? '', prompt: formatPrompt(input, retrieveFacts(input)) },
    SELLER_INTENTS,
  );
  return estimateTokens(`${req.system}\n${req.prompt}`);
};

describe('device prompt size', () => {
  it('keeps easy presets under 350 tokens and everything far below the old ~870', () => {
    // Hard presets are keyword pre-routed: Nano only gets the plain draft request.
    const draftTokens = (input: string) =>
      estimateTokens(
        `${TASKS.reply.deviceSystem}\n${DRAFT_RULES}\n${formatPrompt(input, retrieveFacts(input))}`,
      );
    const report = PRESETS.map((p) => ({
      label: p.label,
      level: p.level,
      call: p.level === 'hard' ? 'draft' : 'merged',
      tokens: p.level === 'hard' ? draftTokens(p.text) : deviceTokens(p.text),
    }));
    console.table(report);
    for (const r of report) {
      // Hard presets only draft, in parallel with the cloud call.
      expect(r.tokens).toBeLessThan(r.level === 'easy' ? 350 : r.level === 'medium' ? 450 : 500);
    }
    expect(estimateTokens(formatPrompt('x', shopFacts()))).toBeGreaterThan(500);
  });
});

describe('retrieveFacts', () => {
  it('includes only the mentioned product, with stock', () => {
    const facts = retrieveFacts(preset('Stock / size'));
    // Sizes, not unit counts: counts invite claims like "we have 3 in stock".
    expect(facts).toContain('Indigo Block-Print Kurta: ₹1,299. In stock: S, M, L. Sold out: XL.');
    expect(facts).not.toContain('Palazzo');
    expect(facts).not.toContain('Size chart');
  });

  it('adds the size chart, fit and care for size + wash questions', () => {
    const facts = retrieveFacts(preset('Size advice'));
    expect(topicsOf(preset('Size advice'))).toEqual(['sizing', 'care']);
    expect(facts).toContain('Chanderi Anarkali');
    expect(facts).toContain('Size chart');
    expect(facts).toContain('Fit: Fitted bodice');
    expect(facts).toContain('Care: Dry clean');
  });

  it('adds shipping and payment lines for delivery + COD, with the city resolved', () => {
    const facts = retrieveFacts(preset('Delivery + COD'));
    expect(facts).toContain('Delivery to Pune (metro city): 3-5 business days.');
    expect(facts).not.toContain('5-7');
    expect(facts).toContain('Payment: UPI, cards, or cash on delivery');
    expect(facts).not.toContain('Returns:');
  });

  it('falls back to a one-line catalog when no product is named', () => {
    expect(retrieveFacts('hello, what do you sell?')).toMatch(
      /^Products: Indigo Block-Print Kurta ₹1,299; /,
    );
  });

  it('detects returns, damaged items and order changes', () => {
    expect(topicsOf('the stitching is torn, can I return it?')).toEqual(['returns', 'damaged']);
    expect(topicsOf('please cancel my order')).toEqual(['orders']);
  });
});

describe('size logic', () => {
  it('parses measurements in either order', () => {
    expect(measurementOf('I usually wear a 36 bust')).toEqual({ measure: 'bust', value: 36 });
    expect(measurementOf('my waist is 31')).toEqual({ measure: 'waist', value: 31 });
    expect(measurementOf('38" chest')).toEqual({ measure: 'bust', value: 38 });
    expect(measurementOf('which size?')).toBeNull();
  });

  it('picks the smallest fitting size and the nearest in-stock alternative', () => {
    expect(sizeFor('bust', 36)).toBe('M');
    expect(sizeFor('bust', 36.5)).toBe('L');
    expect(sizeFor('hip', 50)).toBeNull();
    const anarkali = CATALOG.find((p) => p.name === 'Chanderi Anarkali')!;
    expect(alternativeSize(anarkali, 'M')).toBe('L');
    const kurta = CATALOG.find((p) => p.name === 'Indigo Block-Print Kurta')!;
    expect(alternativeSize(kurta, 'XL')).toBe('L');
  });
});

describe('reply checks', () => {
  const run = (input: string, text: string) =>
    REPLY_CHECKS.map((c) => ({
      name: c.name,
      r: c.run({ text, input, facts: retrieveFacts(input), task: 'reply' }),
    }))
      .filter((x) => !x.r.ok)
      .map((x) => x.name);

  it('size advice must name the size and the in-stock alternative', () => {
    const q = preset('Size advice');
    expect(run(q, 'Hi! The team will check and get back to you. Team Studio Meera')).toEqual([
      'size-answer',
      'follow-ups',
    ]);
    expect(
      run(
        q,
        '1. With a 36 bust you are an M, but M is sold out in the Anarkali. 2. Dry clean first.',
      ),
    ).toEqual(['size-answer']);
    expect(
      run(
        q,
        '1. A 36 bust is our M, which is sold out in the Chanderi Anarkali; L is in stock and suits the fitted bodice.\n2. Dry clean it the first time and the colour holds well. Team Studio Meera',
      ),
    ).toEqual([]);
  });

  it('policy questions must state the facts, not defer', () => {
    const q = preset('Delivery + COD');
    expect(run(q, 'The team will check your order and get back to you. Team Studio Meera')).toEqual(
      ['policy-facts', 'follow-ups'],
    );
    expect(
      run(
        q,
        '1. Pune is a metro city, so delivery takes 3-5 business days after dispatch; the team will check order #4821.\n2. Yes, cash on delivery is available for ₹50 extra. Team Studio Meera',
      ),
    ).toEqual([]);
  });

  it('price questions need the price; single questions need no numbering', () => {
    expect(run(preset('Price'), 'It is lovely! Team Studio Meera')).toEqual(['required-facts']);
    expect(run(preset('Price'), 'The Cotton Palazzo Set is ₹1,850. Team Studio Meera')).toEqual([]);
  });
});

describe('size check is computed from the chart and stock, not the preset', () => {
  const run = (input: string, text: string) =>
    REPLY_CHECKS.map((c) => ({
      name: c.name,
      r: c.run({ text, input, facts: retrieveFacts(input), task: 'reply' }),
    }))
      .filter((x) => !x.r.ok)
      .map((x) => `${x.name}: ${(x.r as { detail: string }).detail}`);

  it('kurta, waist 33: XL fits, XL is sold out, so L must be suggested', () => {
    const q = 'My waist is 33, which size should I take in the indigo kurta?';
    expect(sizeFor('waist', 33)).toBe('XL');
    expect(run(q, 'You would be an XL. Team Studio Meera')).toEqual([
      'size-answer: Indigo Block-Print Kurta XL sold out; expected L suggested',
    ]);
    expect(
      run(
        q,
        'XL fits a 33 waist but is sold out; the relaxed-fit L is in stock. Team Studio Meera',
      ),
    ).toEqual([]);
  });

  it('palazzo, 39 hip: M fits and is in stock, so no alternative is needed', () => {
    const q = 'I have a 39 hip, what size palazzo set should I order?';
    expect(run(q, 'Go for M, it is in stock. Team Studio Meera')).toEqual([]);
    expect(run(q, 'Go for L. Team Studio Meera')).toEqual(['size-answer: expected size M']);
  });
});

describe('delivery tiers', () => {
  const policy = REPLY_CHECKS.find((c) => c.name === 'policy-facts')!;
  const check = (input: string, text: string) => policy.run({ text, input, task: 'reply' });

  it('resolves metro and non-metro cities', () => {
    expect(deliveryTierOf('send it to Pune please')).toEqual({ city: 'Pune', tier: 'metro' });
    expect(deliveryTierOf('to new  delhi')).toEqual({ city: 'New Delhi', tier: 'metro' });
    expect(deliveryTierOf('Nagpur address')).toEqual({ city: 'Nagpur', tier: 'other' });
    expect(deliveryTierOf('somewhere')).toBeNull();
  });

  it('fails the wrong range for a named city', () => {
    const q = 'When will it reach Pune?';
    expect(check(q, 'It takes 3-5 business days.')).toEqual({ ok: true });
    expect(check(q, 'It takes 5-7 business days.')).toMatchObject({
      ok: false,
      detail: 'Pune should get 3-5 business days',
    });
    expect(check(q, 'Metro 3-5 days, elsewhere 5 to 7 days.')).toMatchObject({ ok: false });
    expect(check('How long to Jaipur?', 'About 5 to 7 business days.')).toEqual({ ok: true });
    expect(check('How long will delivery take?', 'Usually 3-5 days.')).toEqual({ ok: true });
  });

  it('gives Nano a short two-tier line when no city is named', () => {
    const facts = retrieveFacts('how long does delivery take?');
    expect(facts).toContain('3-5 business days to metro cities, 5-7 elsewhere');
    expect(facts).not.toContain('Ahmedabad');
  });
});

describe('numbering', () => {
  const numbered = REPLY_CHECKS.find((c) => c.name === 'numbered')!;
  const run = (text: string, input: string) => numbered.run({ text, input, task: 'reply' });

  it('is required only for three or more questions', () => {
    expect(run('Yes and no.', 'A? B?')).toEqual({ ok: true });
    expect(run('Yes, no, maybe.', 'A? B? C?')).toMatchObject({ ok: false });
    expect(run('1. Yes 2. No 3. Maybe', 'A? B? C?')).toEqual({ ok: true });
  });

  it('formatNumbered puts inline answers on their own lines', () => {
    expect(formatNumbered('Thanks! 1. Yes, it is. 2. No. 3. Maybe.')).toBe(
      'Thanks!\n1. Yes, it is.\n2. No.\n3. Maybe.',
    );
    expect(formatNumbered('1. Yes. 2. No.')).toBe('1. Yes.\n2. No.');
    expect(formatNumbered('Hi\n1. Yes\n2. No')).toBe('Hi\n1. Yes\n2. No');
    expect(formatNumbered('It is ₹1,850. Delivery 3-5 days.')).toBe(
      'It is ₹1,850. Delivery 3-5 days.',
    );
  });
});
