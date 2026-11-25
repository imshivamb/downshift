import { describe, expect, it } from 'vitest';
import { ThinkingLevel } from 'firebase/ai';
import { parseThinking } from '../src/adapter';

describe('parseThinking', () => {
  it('maps levels, off and budgets', () => {
    expect(parseThinking('minimal')).toEqual({ thinkingLevel: ThinkingLevel.MINIMAL });
    expect(parseThinking(' HIGH ')).toEqual({ thinkingLevel: ThinkingLevel.HIGH });
    expect(parseThinking('off')).toEqual({ thinkingBudget: 0 });
    expect(parseThinking('512')).toEqual({ thinkingBudget: 512 });
    expect(parseThinking('-1')).toEqual({ thinkingBudget: -1 });
  });

  it('treats empty or unknown values as the model default', () => {
    expect(parseThinking('')).toBeUndefined();
    expect(parseThinking('turbo')).toBeUndefined();
  });
});
