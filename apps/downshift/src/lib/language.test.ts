import { describe, expect, it } from 'vitest';
import { routingLanguage } from './language';

describe('routingLanguage', () => {
  it('ignores romanized Hindi that Chrome tags as Hindi', () => {
    expect(routingLanguage('hi', 'dupatta kitne ka hai?')).toBeUndefined();
    expect(routingLanguage('hi-Latn', 'Bhai mera order kab tak aayega?')).toBeUndefined();
  });

  it('keeps Devanagari Hindi and other Latin-script languages', () => {
    expect(routingLanguage('hi', 'मुझे अनारकली का L साइज़ चाहिए।')).toBe('hi');
    expect(routingLanguage('es', '¿Tienen la kurta en talla M?')).toBe('es');
    expect(routingLanguage('en', 'Is the kurta in stock?')).toBe('en');
  });
});
