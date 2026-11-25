/** Append to free-text task prompts so models return a clean, sendable reply. */
export const PLAIN_TEXT_RULES =
  'Output only the reply text itself. Do not wrap it in quotes. Do not use emoji. ' +
  'Do not add a preamble like "Here is a reply", notes, or markdown.';

/** Serializes context for a single-turn prompt. */
export function formatContext(context: unknown): string | null {
  if (context === undefined || context === null || context === '') return null;
  return typeof context === 'string' ? context : JSON.stringify(context, null, 2);
}

/**
 * Builds the single user turn. On-device models are single-turn, so context and input
 * always travel together in one message, never as history.
 */
export function formatPrompt(input: string, context?: unknown): string {
  const ctx = formatContext(context);
  return ctx ? `Context:\n${ctx}\n\nMessage:\n${input}` : input;
}

const WRAPPING_QUOTES: [string, string][] = [
  ['"', '"'],
  ["'", "'"],
  ['“', '”'],
  ['‘', '’'],
];

/** Trims and removes one pair of quotes wrapped around the whole answer. */
export function cleanText(text: string): string {
  let out = text.trim();
  for (const [open, close] of WRAPPING_QUOTES) {
    if (out.length >= 2 && out.startsWith(open) && out.endsWith(close)) {
      const inner = out.slice(1, -1);
      // Only strip if the quote char doesn't also appear inside (e.g. a quoted phrase).
      if (!inner.includes(open) && !inner.includes(close)) out = inner.trim();
      break;
    }
  }
  return out;
}

/** Added to the system prompt of instant drafts, which run with only a few local facts. */
export const DRAFT_RULES =
  'Quick first reply, two sentences at most: acknowledge the message, answer what the shop ' +
  'information covers, and promise a follow-up for the rest. Never state an order status, ' +
  'dispatch, delivery date or size shipped unless given.';

/** Drafts are previews: cut at a sentence boundary past this many characters. */
export const MAX_DRAFT_CHARS = 320;

/** Caps a draft for display. The device can't be stopped mid-generation, only shortened. */
export function capDraft(text: string, max = MAX_DRAFT_CHARS): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > max / 3 ? cut.slice(0, end + 1) : `${cut.trimEnd()}…`;
}

const STATUS_CLAIM =
  /\b(dispatched|shipped|delivered|out for delivery|in transit|on its way|on the way)\b/i;

/**
 * Drops draft sentences that state an order status the customer's message and the facts
 * don't support, e.g. "Your Anarkali in size S was dispatched yesterday". Small models
 * invent these; a sentence is kept if its status phrase appears in any source.
 */
export function dropUnsupportedStatusClaims(
  text: string,
  sources: string[],
): { text: string; dropped: string[] } {
  const haystack = sources.join('\n').toLowerCase();
  const sentences = text.match(/[^.!?\n]+[.!?]*\s*|\n+/g) ?? [text];
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const sentence of sentences) {
    const claim = STATUS_CLAIM.exec(sentence)?.[1];
    if (claim && !haystack.includes(claim.toLowerCase())) dropped.push(sentence.trim());
    else kept.push(sentence);
  }
  return { text: kept.join('').trim(), dropped };
}
