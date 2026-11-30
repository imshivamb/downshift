import { describe, expect, it } from 'vitest';
import {
  guessIntent,
  languageOf,
  priorityOf,
  relativeTime,
  resolveIntent,
  routeLabel,
  timeAgo,
} from './labels';
import { TASKS } from './tasks';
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

describe('fixes from the first Nano run', () => {
  it('labels a language route on romanized text as Hinglish', () => {
    expect(routeLabel('cloud', 'rule:language=hi', 'hinglish').short).toBe('Hinglish message');
    expect(routeLabel('cloud', 'rule:language=hi', 'hi').short).toBe('Hindi message');
  });

  it('tags size questions as Size, even when the model says Stock', () => {
    const neha =
      'Hi team, I usually wear a 36 bust. Which size should I take in the Chanderi Anarkali? Also does the colour fade after washing?';
    expect(resolveIntent('stock', neha)).toBe('size');
    expect(resolveIntent(null, 'my waist is 31, which size palazzo shud i order?')).toBe('size');
    expect(resolveIntent('stock', 'is XL available in indigo kurta')).toBe('stock');
    expect(resolveIntent('complaint', 'the kurta is torn, which size was it?')).toBe('complaint');
    expect(guessIntent('Anarkali M size kab aayega wapas stock mein?')).toBe('stock');
    expect(guessIntent('Hiii does the indigo colour bleed??')).toBe('care');
    expect(resolveIntent('stock', 'Is the Cotton Palazzo Set machine washable?')).toBe('care');
    expect(guessIntent('can i iron the chanderi on high heat?')).toBe('care');
    expect(guessIntent('Kurta ka colour wash ke baad fade hota hai kya?')).toBe('care');
  });

  it('detects short Hinglish', () => {
    expect(languageOf('dupatta kitne ka hai?')).toBe('hinglish');
    expect(languageOf('kurta S size milega?')).toBe('hinglish');
  });

  it('counts up from now', () => {
    const t = 1_000_000_000;
    expect(relativeTime(t, t + 3_000)).toBe('now');
    expect(relativeTime(t, t + 23_000)).toBe('23s');
    expect(relativeTime(t, t + 61_000)).toBe('1m');
    expect(relativeTime(t, t + 119 * 60_000)).toBe('1h');
    expect(timeAgo(t, t + 2_000)).toBe('just now');
    expect(timeAgo(t, t + 5 * 60_000)).toBe('5m ago');
  });
});

describe('spam', () => {
  it('screens the demo spam before any model call, and the reply task skips spam', () => {
    const spam = DEMO_MESSAGES.filter((m) => guessIntent(m.text) === 'spam').map((m) => m.customer);
    expect(spam).toEqual(['Growth Hub', 'Collab Studio']);
    expect(TASKS.reply.skipIntents).toEqual(['spam']);
    expect(TASKS.replyAnyway.skipIntents).toEqual([]);
  });
});
