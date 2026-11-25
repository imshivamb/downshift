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

export function routeLabel(route: Route, reason: string): RouteLabel {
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
        explain: 'Pinned to this laptop: this message never leaves it.',
      };
    }
    return {
      side: 'device',
      short: 'free',
      explain: 'Written by Gemini Nano on this laptop. No cloud call, no cost.',
    };
  }
  return { side: 'cloud', ...cloudReason(reason) };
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

function cloudReason(reason: string): { short: string; explain: string } {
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
      const name = languageName(value);
      return {
        short: `${name} message`,
        explain: `Written in ${name}; Gemini Nano here replies in English only.`,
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
        short: 'needs extra care',
        explain: 'Messages like this one have needed the cloud before.',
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

const INTENT_PATTERNS: [string, RegExp][] = [
  [
    'spam',
    /\b(followers|promo(te|tion)|collab|crypto|earn \d|dm for|click here|giveaway|lottery|seo)\b/i,
  ],
  [
    'return',
    /\b(refund\w*|return\w*|exchang\w*|money back|paisa wapas|paise wapas|wapas)\b|वापस|रिफंड/i,
  ],
  [
    'complaint',
    /\b(complain\w*|worst|pathetic|disappoint\w*|cheat\w*|fraud|torn|damag\w*|defect\w*|faded|bekaar|ghatiya)\b|खराब|शिकायत/i,
  ],
  ['order', /\b(order|cancel\w*|track\w*|dispatch\w*|awb|courier)\b|ऑर्डर/i],
  [
    'custom',
    /\b(custom\w*|bulk|wholesale|stitch\w* to measure|made to order|personali[sz]e|alter\w*)\b/i,
  ],
  ['size', /\b(size|fit|bust|waist|hip|chest|measure\w*|xl|small|medium)\b|साइज़|साइज/i],
  ['ship', /\b(deliver\w*|ship\w*|cod|cash on delivery|reach|kab tak|pin ?code)\b|डिलीवरी/i],
  ['price', /\b(price|cost|how much|kitne|kitna|rate|discount|offer)\b|कीमत|दाम/i],
  ['stock', /\b(stock|available|availability|in stock|restock|milega|hai kya)\b|उपलब्ध/i],
];

/** Best-guess intent when Downshift didn't classify the message. */
export function guessIntent(text: string): string {
  return INTENT_PATTERNS.find(([, re]) => re.test(text))?.[0] ?? 'other';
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
  spam: 'Spam',
  other: 'Other',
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
  /\b(hai|hain|kya|nahi|nahin|mujhe|mera|meri|kab|kitne|kitna|chahiye|bhi|aur|hoga|kar|karo|kijiye|bhai|didi|yaar|accha|achha|thik|theek|wala|wali|milega|bata|batao|ji)\b/gi;

export function languageOf(text: string): Language {
  if (/[ऀ-ॿ]/.test(text)) return 'hi';
  return (text.match(HINGLISH)?.length ?? 0) >= 2 ? 'hinglish' : 'en';
}

export const LANGUAGE_LABELS: Record<Language, string> = {
  en: 'English',
  hinglish: 'Hinglish',
  hi: 'Hindi',
};

/** "now", "4m", "2h", "Mon". */
export function relativeTime(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return 'now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  return new Date(at).toLocaleDateString('en-IN', { weekday: 'short' });
}

export const formatSeconds = (ms: number) =>
  ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;

export const CHANNEL_NAMES: Record<Channel, string> = {
  instagram: 'Instagram',
  whatsapp: 'WhatsApp',
  email: 'Email',
};
