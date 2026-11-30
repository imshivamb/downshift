import { create } from 'zustand';
import type { DownshiftConfig, Side } from '@imshivamb/downshift';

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

export type View = 'inbox' | 'learning' | 'lab' | 'shop';

/** Routing settings from Remote Config, as the app last read them. */
export interface Tuning {
  config: DownshiftConfig;
  /** 'remote': fetched from the console; 'cached'/'defaults' when the fetch failed. */
  source: 'remote' | 'cached';
  /** Real-time updates are connected. */
  live: boolean;
  /** When values last changed while the app was open. */
  updatedAt: number | null;
  /** Config fields that changed in that update. */
  changed: (keyof DownshiftConfig)[];
}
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
  tuning: Tuning | null;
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
  tuning: null,
  set: (patch) => set(patch),
}));

const PATHS: Record<View, string> = {
  inbox: '/',
  learning: '/learning',
  lab: '/lab',
  shop: '/shop',
};

function viewFromPath(): View {
  if (typeof location === 'undefined') return 'inbox';
  if (location.pathname.startsWith('/shop')) return 'shop';
  if (location.pathname.startsWith('/learning')) return 'learning';
  if (location.pathname.startsWith('/lab')) return 'lab';
  return 'inbox';
}

export const pathOf = (view: View) => PATHS[view];

export function navigate(view: View) {
  const path = PATHS[view];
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
