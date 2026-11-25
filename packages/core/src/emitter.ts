import type { Route, RunResult, Side } from './types';

export interface DownshiftEvents {
  /** The route is settled and the answer call is about to start. */
  route: { task: string; side: Side; reason: string };
  /** A device answer failed verification (or errored) and is being rerun on the cloud. */
  cascade: { task: string; failed: string; deviceText: string | null };
  /** A request finished. Spot-check learning (milestone 5) subscribes here. */
  result: RunResult;
  /** Instant device draft for a cloud-routed request. Emitted from milestone 4. */
  draft: { task: string; text: string; route: Route };
}

export type Listener<T> = (payload: T) => void;

/** Tiny typed event emitter. A throwing listener never breaks a request. */
export class Emitter<E extends object> {
  private readonly listeners: { [K in keyof E]?: Set<Listener<E[K]>> } = {};

  on<K extends keyof E>(event: K, listener: Listener<E[K]>): () => void {
    (this.listeners[event] ??= new Set()).add(listener);
    return () => this.off(event, listener);
  }

  off<K extends keyof E>(event: K, listener: Listener<E[K]>): void {
    this.listeners[event]?.delete(listener);
  }

  emit<K extends keyof E>(event: K, payload: E[K]): void {
    for (const listener of this.listeners[event] ?? []) {
      try {
        listener(payload);
      } catch (e) {
        console.error(`[downshift] '${String(event)}' listener threw`, e);
      }
    }
  }
}
