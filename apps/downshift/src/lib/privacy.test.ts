import { describe, expect, it } from 'vitest';
import { DEMO_MESSAGES } from './demo-messages';
import { personalDetails } from './privacy';

describe('personalDetails', () => {
  it('finds phone numbers, emails and addresses', () => {
    expect(personalDetails('Call me on 98200 12345')).toEqual(['phone number']);
    expect(personalDetails('my number is +91 98201-44312')).toEqual(['phone number']);
    expect(personalDetails('mail me at riya@example.com')).toEqual(['email address']);
    expect(
      personalDetails('Deliver to Flat 302, Sai Residency, Andheri East, Mumbai 400069'),
    ).toEqual(['address']);
  });

  it('ignores order numbers, prices and the word "address"', () => {
    expect(personalDetails('Order 4519, paid ₹2,499')).toEqual([]);
    expect(personalDetails('it was delivered to the wrong address')).toEqual([]);
    expect(personalDetails('I usually wear a 36 bust')).toEqual([]);
  });

  it('pins exactly the demo messages that carry personal details', () => {
    const pinned = DEMO_MESSAGES.filter((m) => personalDetails(m.text).length).map(
      (m) => m.customer,
    );
    expect(pinned).toEqual(['Anjali Menon']);
  });
});
