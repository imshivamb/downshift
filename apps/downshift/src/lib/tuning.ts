import type { DownshiftConfig } from '@imshivamb/downshift';
import { toast } from 'sonner';
import type { Runtime } from './downshift';
import { useApp } from './store';

/**
 * Remote Config tuning, live: the router reads its config on every request, so a value
 * published in the Firebase console applies to the next message. This keeps the app's
 * view of it current and says what changed.
 */

const pct = (v: unknown) => `${Math.round((v as number) * 100)}%`;
const fixed = (v: unknown) => (v as number).toFixed(2);
const onOff = (v: unknown) => (v ? 'on' : 'off');

/** The settings an update message names, and how to show their values. */
const SHOWN: { key: keyof DownshiftConfig; label: string; format: (v: unknown) => string }[] = [
  { key: 'thresholdDefault', label: 'threshold', format: fixed },
  { key: 'spotCheckRate', label: 'spot-check rate', format: pct },
  { key: 'targetPassRate', label: 'quality target', format: pct },
  { key: 'learningMinSamples', label: 'grades before learning', format: String },
  { key: 'deviceKillSwitch', label: 'on-device kill switch', format: onOff },
  { key: 'instantDraft', label: 'instant drafts', format: onOff },
];

export function changedFields(a: DownshiftConfig, b: DownshiftConfig): (keyof DownshiftConfig)[] {
  return (Object.keys(b) as (keyof DownshiftConfig)[]).filter(
    (k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]),
  );
}

/** "threshold 0.60 → 0.70, spot-check rate 10% → 50%", or null if nothing shown changed. */
export function describeChanges(a: DownshiftConfig, b: DownshiftConfig): string | null {
  const changed = new Set(changedFields(a, b));
  const parts = SHOWN.filter((s) => changed.has(s.key)).map(
    (s) => `${s.label} ${s.format(a[s.key])} → ${s.format(b[s.key])}`,
  );
  const other = [...changed].filter((k) => !SHOWN.some((s) => s.key === k));
  if (other.length)
    parts.push(other.length === 1 ? 'one more setting' : `${other.length} more settings`);
  return parts.length ? parts.join(', ') : null;
}

let started = false;

export async function startTuning(rt: Runtime) {
  if (started) return;
  started = true;
  const set = useApp.getState().set;
  const ok = await rt.rc.ready;
  set({
    tuning: {
      config: rt.rc.get(),
      source: ok ? 'remote' : 'cached',
      live: true,
      updatedAt: null,
      changed: [],
    },
  });
  rt.rc.onUpdate(() => {
    const prev = useApp.getState().tuning;
    const next = rt.rc.get();
    const changed = prev ? changedFields(prev.config, next) : [];
    set({
      tuning: { config: next, source: 'remote', live: true, updatedAt: Date.now(), changed },
    });
    const what = prev && describeChanges(prev.config, next);
    if (what) toast(`Remote Config updated: ${what}. Applies from the next message.`);
  });
  // The listener reports a broken connection only through liveError; check it once.
  setTimeout(() => {
    const t = useApp.getState().tuning;
    if (t && rt.rc.liveError) set({ tuning: { ...t, live: false } });
  }, 5000);
}
