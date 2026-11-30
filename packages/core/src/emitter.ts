import type { RunResult, Side, SpotCheckOutcome } from './types';

/** Every event carries the request `id`, which also appears on the RunResult. */
export interface DownshiftEvents {
  /** The route is settled. */
  route: { id: number; task: string; side: Side; reason: string };
  /** A device answer failed verification (or errored) and is being rerun on the cloud. */
  cascade: { id: number; task: string; failed: string; deviceText: string | null };
  /** A request finished. */
  result: RunResult;
  /** The cloud graded an on-device answer, and the bucket's stats were updated. */
  spotcheck: SpotCheckOutcome;
  /**
   * On-device draft text for a cloud-routed request, emitted repeatedly as it streams
   * (`done: false`) and once at the end (`done: true`). Drafts can keep arriving after
   * the result; UIs should ignore drafts for requests that already have a result.
   */
  draft: { id: number; task: string; text: string; done: boolean };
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
