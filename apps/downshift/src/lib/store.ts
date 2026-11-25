import { create } from 'zustand';
import type { Side } from '@imshivamb/downshift';

/** Transient, in-memory UI state. Durable data lives in IndexedDB (see db.ts). */

/** A message Downshift is working on right now. */
export interface LiveDraft {
  phase: 'reading' | 'writing' | 'drafting' | 'cascade';
  side: Side | null;
  reason: string | null;
  /** Streaming on-device draft for a cloud-routed message. */
  draft: string | null;
  /** The device answer that failed a check, during a cascade. */
  deviceText: string | null;
  startedAt: number;
}

export type ModelState =
  | { state: 'checking' }
  | { state: 'warming' }
  | { state: 'ready'; warmMs: number | null }
  | { state: 'downloadable' }
  | { state: 'downloading'; progress: number | null }
  | { state: 'unsupported'; detail: string };

export type View = 'inbox' | 'shop';
export type Filter = 'all' | 'review' | 'done';
export type Speed = 1 | 5;

interface AppState {
  view: View;
  selectedId: string | null;
  filter: Filter;
  /** On narrow screens: whether the detail pane is showing instead of the list. */
  showDetail: boolean;
  live: Record<string, LiveDraft>;
  /** Message ids waiting for the device, in processing order. */
  queue: string[];
  model: ModelState;
  online: boolean;
  stream: { playing: boolean; speed: Speed; remaining: number };
  set: (patch: Partial<Omit<AppState, 'set'>>) => void;
}

export const useApp = create<AppState>((set) => ({
  view: viewFromPath(),
  selectedId: null,
  filter: 'all',
  showDetail: false,
  live: {},
  queue: [],
  model: { state: 'checking' },
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  stream: { playing: false, speed: 1, remaining: 0 },
  set: (patch) => set(patch),
}));

function viewFromPath(): View {
  return typeof location !== 'undefined' && location.pathname.startsWith('/shop')
    ? 'shop'
    : 'inbox';
}

export function navigate(view: View) {
  const path = view === 'shop' ? '/shop' : '/';
  if (location.pathname !== path) history.pushState(null, '', path);
  useApp.getState().set({ view });
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => useApp.getState().set({ view: viewFromPath() }));
}

export function setLive(id: string, patch: Partial<LiveDraft>) {
  const { live, set } = useApp.getState();
  const prev = live[id] ?? {
    phase: 'reading',
    side: null,
    reason: null,
    draft: null,
    deviceText: null,
    startedAt: Date.now(),
  };
  set({ live: { ...live, [id]: { ...prev, ...patch } } });
}

export function clearLive(id: string) {
  const { live, set } = useApp.getState();
  if (!(id in live)) return;
  const next = { ...live };
  delete next[id];
  set({ live: next });
}
