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
