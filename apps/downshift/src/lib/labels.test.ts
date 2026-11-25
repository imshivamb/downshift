import { describe, expect, it } from 'vitest';
import { guessIntent, languageOf, priorityOf, routeLabel } from './labels';
import { DEMO_MESSAGES } from './demo-messages';

describe('route labels', () => {
  it('reads like a seller would say it', () => {
    expect(routeLabel('device', 'triage:score=0.80>=0.60').short).toBe('free');
    expect(routeLabel('cloud', 'rule:keyword=refund').short).toBe('refund request');
    expect(routeLabel('cloud', 'rule:keyword=paisa wapas').short).toBe('refund request');
    expect(routeLabel('cloud', 'rule:keyword=consumer court').short).toBe('legal threat');
    expect(routeLabel('cloud', 'rule:questions=3').short).toBe('3 questions');
    expect(routeLabel('cloud', 'rule:language=hi').short).toBe('Hindi message');
    expect(routeLabel('cloud', 'triage:sentiment=negative').short).toBe('upset customer');
    expect(routeLabel('device->cloud', 'cascade:grounded-numbers').short).toBe(
      'double-checked numbers',
    );
    expect(routeLabel('device', 'rule:offline').short).toBe('offline');
    expect(routeLabel('cloud->device', 'triage:complexity=4')).toMatchObject({
      side: 'device',
      short: 'cloud unavailable',
    });
  });

  it('never shows a raw reason code in the badge', () => {
    for (const reason of [
      'rule:tokens=2000>1500',
      'triage:invalid',
      'bucket:threshold=0.75',
      'weird',
    ]) {
      expect(routeLabel('cloud', reason).short).not.toMatch(/[:=]/);
    }
  });
});

describe('message heuristics', () => {
  it('guesses intent, language and priority', () => {
    expect(guessIntent('I want a refund')).toBe('return');
    expect(guessIntent('Get 10k real followers, DM for promo')).toBe('spam');
    expect(guessIntent('which size should I take?')).toBe('size');
    expect(languageOf('मुझे अनारकली चाहिए')).toBe('hi');
    expect(languageOf('Bhai mera order kab tak aayega?')).toBe('hinglish');
    expect(languageOf('Is the kurta in stock?')).toBe('en');
    expect(priorityOf('stock', 'need it for my wedding tomorrow', null)).toBe('high');
    expect(priorityOf('spam', 'promo', null)).toBe('low');
  });

  it('seeds 40-60 demo messages across every channel and language', () => {
    expect(DEMO_MESSAGES.length).toBeGreaterThanOrEqual(40);
    expect(DEMO_MESSAGES.length).toBeLessThanOrEqual(60);
    expect(new Set(DEMO_MESSAGES.map((m) => m.channel))).toEqual(
      new Set(['instagram', 'whatsapp', 'email']),
    );
    expect(new Set(DEMO_MESSAGES.map((m) => languageOf(m.text)))).toEqual(
      new Set(['en', 'hinglish', 'hi']),
    );
    expect(new Set(DEMO_MESSAGES.map((m) => m.id)).size).toBe(DEMO_MESSAGES.length);
  });
});
