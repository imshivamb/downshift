import { useEffect, useState } from 'react';

/**
 * The current time, re-rendering every second while anything shown is under a minute
 * old (so "now" counts up through seconds), and every 30 s after that.
 */
export function useNow(newest: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  const fast = newest !== null && now - newest < 60_000;
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), fast ? 1000 : 30_000);
    return () => clearInterval(t);
  }, [fast]);
  return now;
}
