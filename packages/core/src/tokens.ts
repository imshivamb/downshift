/**
 * Rough token estimate (~4 characters per token for English). Used for the device
 * token budget rule and for cost estimates when a backend doesn't report usage.
 * On-device models don't report token counts, so this is the honest fallback.
 */
export function estimateTokens(text: string): number {
  return text.length === 0 ? 0 : Math.ceil(text.length / 4);
}
