import { useEffect, useState } from 'react';
import type { Downshift, TaskDefinition } from '@imshivamb/downshift';
import {
  addResult,
  addSpotCheck,
  emptyTotals,
  summarizeTotals,
  type DownshiftTotals,
} from './totals';

/**
 * Live totals for a Downshift instance: subscribes to its `result` and `spotcheck`
 * events while mounted. Counts requests made after mount.
 */
export function useDownshiftStats<T extends Record<string, TaskDefinition>>(ds: Downshift<T>) {
  const [totals, setTotals] = useState<DownshiftTotals>(emptyTotals);
  useEffect(() => {
    const offResult = ds.on('result', (r) => setTotals((t) => addResult(t, r)));
    const offCheck = ds.on('spotcheck', (o) => setTotals((t) => addSpotCheck(t, o)));
    return () => {
      offResult();
      offCheck();
    };
  }, [ds]);
  return { totals, summary: summarizeTotals(totals) };
}
