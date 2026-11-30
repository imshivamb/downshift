import type { Route } from '@imshivamb/downshift';
import type { Channel, Language, Priority } from './db';

/**
 * Turns Downshift's machine-readable reasons into words a seller understands, plus the
 * small heuristics the inbox uses when no model classified a message (pre-routed or
 * offline messages skip on-device classification).
 */

export interface RouteLabel {
  side: 'device' | 'cloud';
  /** Short badge text after the side, e.g. "free" or "refund request". */
  short: string;
  /** One sentence for the details card. */
  explain: string;
}

const KEYWORD_LABELS: [RegExp, string][] = [
  [/refund|money back|paisa|paise/, 'refund request'],
  [/cancel/, 'cancellation'],
  [/complaint/, 'complaint'],
  [/chargeback/, 'payment dispute'],
  [/legal|lawyer|consumer court|police/, 'legal threat'],
  [/fraud/, 'fraud claim'],
];

const CHECK_LABELS: Record<string, string> = {
  'grounded-numbers': 'a number it couldn’t back up',
  'size-answer': 'the size advice',
  'policy-facts': 'a shop policy',
  'required-facts': 'the price',
  'meta-leak': 'the wording',
  'follow-ups': 'too many follow-ups',
  numbered: 'the numbered answers',
  length: 'the length',
  'no-emoji': 'emoji',
  'banned-claims': 'a refund promise',
  schema: 'the format',
  'device-error': 'an on-device error',
};

const languageName = (code: string) => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
};

/**
 * `language` is the message's own language tag, so a language reason on romanized text
 * reads "Hinglish", not "Hindi".
 */
export function routeLabel(route: Route, reason: string, language?: Language): RouteLabel {
  if (route === 'cloud->device') {
    return {
      side: 'device',
      short: 'cloud unavailable',
      explain: 'The cloud didn’t answer twice, so this reply was written on this laptop instead.',
    };
  }
  if (route === 'device->cloud' || reason.startsWith('cascade:')) {
    const check = reason.replace(/^cascade:/, '');
    const what = CHECK_LABELS[check] ?? check;
    return {
      side: 'cloud',
      short: `double-checked ${shortCheck(check)}`,
      explain: `The on-device draft got ${what} wrong, so the cloud rewrote it.`,
    };
  }
  if (route === 'device') {
    if (reason === 'rule:offline') {
      return { side: 'device', short: 'offline', explain: 'Written on this laptop while offline.' };
    }
    if (reason.startsWith('rule:privacy')) {
      return {
        side: 'device',
        short: 'private',
        explain:
          'This message has personal details, so it was answered on this laptop and never sent to the cloud.',
      };
    }
    return {
      side: 'device',
      short: 'free',
      explain: 'Written by Gemini Nano on this laptop. No cloud call, no cost.',
    };
  }
  return { side: 'cloud', ...cloudReason(reason, language) };
}

function shortCheck(check: string): string {
  const map: Record<string, string> = {
    'grounded-numbers': 'numbers',
    'size-answer': 'size',
    'policy-facts': 'policy',
    'required-facts': 'price',
    'meta-leak': 'wording',
    'follow-ups': 'follow-ups',
    numbered: 'format',
    'banned-claims': 'refund wording',
    'device-error': 'after an error',
  };
  return map[check] ?? 'facts';
}

function cloudReason(reason: string, language?: Language): { short: string; explain: string } {
  const [kind = '', value = ''] = reason.split('=');
  switch (kind) {
    case 'rule:keyword': {
      const label = KEYWORD_LABELS.find(([re]) => re.test(value))?.[1] ?? `mentions “${value}”`;
      return { short: label, explain: `Sensitive message (${label}), so it went to the cloud.` };
    }
    case 'rule:questions':
      return {
        short: `${value} questions`,
        explain: `${value} questions in one message: the cloud answers them all more reliably.`,
      };
    case 'rule:length':
      return { short: 'long message', explain: 'A long message is better handled by the cloud.' };
    case 'rule:language': {
      if (language === 'hinglish') {
        return {
          short: 'Hinglish message',
          explain: 'Written in Hinglish, so the cloud wrote the reply.',
        };
      }
      const name = languageName(value);
      return {
        short: `${name} message`,
        explain: `Written in ${name} script, which the cloud replies to more reliably than Gemini Nano.`,
      };
    }
    case 'rule:device-unavailable':
      return {
        short: 'no on-device model',
        explain: 'Gemini Nano isn’t available in this browser, so every reply uses the cloud.',
      };
    case 'rule:kill-switch':
      return { short: 'on-device paused', explain: 'On-device replies are paused remotely.' };
    case 'rule:pinned':
      return { short: 'always cloud', explain: 'This kind of reply is pinned to the cloud.' };
    case 'triage:complexity':
      return {
        short: 'complex question',
        explain: 'Gemini Nano rated this message as hard, so the cloud wrote the reply.',
      };
    case 'triage:sentiment':
      return { short: 'upset customer', explain: 'The customer sounds upset; the cloud replied.' };
    case 'bucket:threshold':
      return {
        short: 'learned from spot-checks',
        explain:
          'Cloud spot-checks found Gemini Nano often gets messages like this wrong, so the cloud wrote it.',
      };
    case 'triage:invalid':
      return {
        short: 'unclear message',
        explain: 'Gemini Nano couldn’t classify this message, so the cloud took it.',
      };
    default:
      if (reason.startsWith('rule:tokens')) {
        return { short: 'lots of context', explain: 'Too much shop context for on-device.' };
      }
      return {
        short: 'harder message',
        explain: 'Scored below the on-device threshold, so the cloud wrote it.',
      };
  }
}

// --- Heuristics for messages no model classified. ---

/**
 * Asks which size to pick: a measurement, "which size", fit. Not "is XL available",
 * which is a stock question.
 */
const SIZE_QUESTION =
  /\b(which size|what size|size should|sizes?\s+(for|is)|should i (take|get|order|pick|go)|between sizes|size chart|true to size|runs? (small|large|big)|will (it|this) fit|bust|waist|hips?|chest|measure\w*)\b|साइज़ चार्ट|कौन सा साइज़/i;

export const isSizeQuestion = (text: string) => SIZE_QUESTION.test(text);

/** Washing, ironing, colour fastness, fabric care. */
const CARE_QUESTION =
  /\b(wash\w*|machine wash\w*|hand wash\w*|fade\w*|bleed\w*|iron\w*|dry ?clean\w*|shrink\w*|care)\b|धो|धुल/i;

export const isCareQuestion = (text: string) => CARE_QUESTION.test(text);

/** First match wins, so the more specific intents come first. */
const INTENT_PATTERNS: [string, RegExp][] = [
  [
    'spam',
    /\b(followers|promo(te|tion)|collab|crypto|earn \d|dm for|click here|giveaway|lottery|seo)\b/i,
  ],
  [
    'return',
    /\b(refund\w*|return\w*|exchang\w*|money back|paisa wapas|paise wapas|wapas kar\w*)\b|पैसे वापस|रिफंड/i,
  ],
  [
    'complaint',
    /\b(complain\w*|worst|pathetic|disappoint\w*|cheat\w*|fraud|torn|damag\w*|defect\w*|hole|stain\w*|charged twice|wrong (address|item)|bekaar|ghatiya)\b|खराब|शिकायत/i,
  ],
  [
    'custom',
    /\b(custom\w*|bulk|wholesale|stitch\w* to measure|made to order|personali[sz]e|alter\w*)\b/i,
  ],
  ['size', SIZE_QUESTION],
  ['stock', /\b(restock\w*|back in stock|wapas stock)\b/i],
  ['order', /\b(cancel\w*|track\w*|awb|my order|mera order|order (no|number|#)|#\d{3,})\b|ऑर्डर/i],
  [
    'ship',
    /\b(deliver\w*|ship\w*|dispatch\w*|courier|cod|cash on delivery|reach|kab tak|aayega|pin ?code)\b|डिलीवरी|पार्सल/i,
  ],
  ['care', CARE_QUESTION],
  ['price', /\b(price|cost|how much|kitne|kitna|rate|discount|offer)\b|कीमत|दाम/i],
  [
    'stock',
    /\b(stock|available|availab\w*|availble|milega|milegi|hai kya|(other|more|which) colou?rs)\b|उपलब्ध|साइज़ चाहिए/i,
  ],
];

/** Best-guess intent when Downshift didn't classify the message. */
export function guessIntent(text: string): string {
  return INTENT_PATTERNS.find(([, re]) => re.test(text))?.[0] ?? 'other';
}

/** Intents a size or care question is often mislabelled as by the on-device classifier. */
const LOOKALIKES = new Set(['stock', 'price', 'other']);

/**
 * The tag shown for a message: the model's intent, corrected where the text is
 * unambiguous. A size question ("36 bust, which size?") is Size even when the model said
 * Stock; "other" falls back to the keyword guess.
 */
export function resolveIntent(modelIntent: string | null, text: string): string {
  if (!modelIntent || modelIntent === 'other') return guessIntent(text);
  if (LOOKALIKES.has(modelIntent) && isSizeQuestion(text)) return 'size';
  if (LOOKALIKES.has(modelIntent) && isCareQuestion(text)) return 'care';
  return modelIntent;
}

export const INTENT_LABELS: Record<string, string> = {
  stock: 'Stock',
  size: 'Size',
  price: 'Price',
  ship: 'Delivery',
  order: 'Order',
  return: 'Return',
  complaint: 'Complaint',
  custom: 'Custom order',
  care: 'Care',
  spam: 'Spam',
  other: 'Other',
};

/** A question type as a seller would name it: "Size questions", "Returns". */
export const TYPE_NAMES: Record<string, string> = {
  stock: 'Stock questions',
  size: 'Size questions',
  price: 'Price questions',
  ship: 'Delivery questions',
  order: 'Order updates',
  return: 'Returns and exchanges',
  complaint: 'Complaints',
  custom: 'Custom orders',
  care: 'Care questions',
  spam: 'Spam',
  other: 'Other messages',
};

const URGENT =
  /\b(urgent\w*|asap|immediately|today|tomorrow|wedding|shaadi|function|jaldi|kal)\b|आज|कल|जल्दी|शादी/i;

export function priorityOf(intent: string, text: string, sentiment: string | null): Priority {
  if (intent === 'spam') return 'low';
  if (intent === 'complaint' || intent === 'return' || sentiment === 'negative') return 'high';
  if (URGENT.test(text)) return 'high';
  return 'normal';
}

const HINGLISH =
  /\b(hai|hain|kya|nahi|nahin|mujhe|mera|meri|mere|kab|kitne|kitna|kitni|chahiye|bhi|aur|hoga|karo|kijiye|bhai|didi|yaar|accha|achha|thik|theek|wala|wali|milega|milegi|bata|batao|aayega|aayegi|wapas|mein|hoon|gaye|tak|kaise|kyun|abhi|jaldi|paisa|paise|sakte|sakta|sakti)\b/gi;

/** Devanagari is Hindi; romanized Hindi words make it Hinglish (one is enough when short). */
export function languageOf(text: string): Language {
  if (/[ऀ-ॿ]/.test(text)) return 'hi';
  const hits = text.match(HINGLISH)?.length ?? 0;
  const words = text.trim().split(/\s+/).length;
  return hits >= 2 || (hits === 1 && words <= 6) ? 'hinglish' : 'en';
}

export const LANGUAGE_LABELS: Record<Language, string> = {
  en: 'English',
  hinglish: 'Hinglish',
  hi: 'Hindi',
};

/** "now", "12s", "4m", "2h", "Mon": counts up from arrival. */
export function relativeTime(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.floor((now - at) / 1000));
  if (s < 10) return 'now';
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return new Date(at).toLocaleDateString('en-IN', { weekday: 'short' });
}

/** For sentences: "just now", "12s ago", "4m ago". */
export function timeAgo(at: number, now = Date.now()): string {
  const t = relativeTime(at, now);
  return t === 'now' ? 'just now' : /\d/.test(t) ? `${t} ago` : `on ${t}`;
}

export const formatSeconds = (ms: number) =>
  ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;

export const CHANNEL_NAMES: Record<Channel, string> = {
  instagram: 'Instagram',
  whatsapp: 'WhatsApp',
  email: 'Email',
};
