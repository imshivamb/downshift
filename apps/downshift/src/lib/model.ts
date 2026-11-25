import type { Runtime } from './downshift';
import { useApp, type ModelState } from './store';

/**
 * Gemini Nano status for onboarding and the top bar: checks availability, warms the model,
 * and drives the one-time download (which Chrome only allows from a user gesture).
 */

const setModel = (model: ModelState) => useApp.getState().set({ model });

export function chromeVersion(): number | null {
  const m = /Chrome\/(\d+)/.exec(navigator.userAgent);
  return m ? Number(m[1]) : null;
}

const UNSUPPORTED_DETAIL = () => {
  const v = chromeVersion();
  if (v === null) return 'Gemini Nano runs in desktop Chrome. This browser doesn’t have it.';
  if (v < 139) return `Gemini Nano needs Chrome 139 or later. This is Chrome ${v}.`;
  return 'Gemini Nano isn’t available in this Chrome. It needs the Prompt API enabled and about 22 GB of free disk.';
};

let started = false;

export async function initModel(rt: Runtime) {
  if (started) return;
  started = true;
  setModel({ state: 'checking' });
  const availability = await rt.adapter.deviceAvailability().catch(() => 'no-api' as const);
  switch (availability) {
    case 'available': {
      setModel({ state: 'warming' });
      const w = await rt.warm;
      setModel(
        w.ok ? { state: 'ready', warmMs: w.ms } : { state: 'unsupported', detail: w.reason ?? '' },
      );
      return;
    }
    case 'downloadable':
      setModel({ state: 'downloadable' });
      return;
    case 'downloading':
      // Already downloading (started earlier): attach to it for progress.
      void downloadModel(rt);
      return;
    default:
      setModel({ state: 'unsupported', detail: UNSUPPORTED_DETAIL() });
  }
}

/** Call from a click: Chrome requires a user gesture to start the download. */
export async function downloadModel(rt: Runtime) {
  setModel({ state: 'downloading', progress: null });
  try {
    await rt.adapter.initializeDeviceModel((p) => setModel({ state: 'downloading', progress: p }));
    await rt.ds.refreshDevice();
    setModel({ state: 'warming' });
    const w = await rt.ds.warmUp();
    setModel(
      w.ok ? { state: 'ready', warmMs: w.ms } : { state: 'unsupported', detail: w.reason ?? '' },
    );
  } catch (e) {
    setModel({ state: 'downloadable' });
    throw e;
  }
}
