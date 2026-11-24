/** Runs `fn` and returns its result with wall-clock latency in milliseconds. */
export async function timed<T>(
  fn: () => Promise<T>,
  now: () => number = () => performance.now(),
): Promise<{ value: T; latencyMs: number }> {
  const start = now();
  const value = await fn();
  return { value, latencyMs: now() - start };
}
