import { describe, expect, it } from 'vitest';
import { timed } from '../src/timing';

describe('timed', () => {
  it('returns the value and elapsed time from the injected clock', async () => {
    const ticks = [100, 142];
    const result = await timed(
      async () => 'ok',
      () => ticks.shift() ?? 0,
    );
    expect(result).toEqual({ value: 'ok', latencyMs: 42 });
  });

  it('propagates errors', async () => {
    await expect(
      timed(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
  });
});
