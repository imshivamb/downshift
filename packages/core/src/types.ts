/**
 * Core Downshift types. This package is pure TypeScript with zero runtime
 * dependencies: no Firebase, no React, no DOM APIs.
 */

/** Where a request was routed by Downshift. */
export type Route = 'device' | 'cloud' | 'device->cloud';

/** Where the underlying SDK reports the request actually ran. */
export type ServedBy = 'on_device' | 'in_cloud';

/** Result of a single model call, as reported by an adapter. */
export interface ModelCallResult {
  text: string;
  servedBy: ServedBy | undefined;
  latencyMs: number;
}

/**
 * The minimal model surface the router needs. Adapters (e.g. @imshivamb/downshift-firebase)
 * implement this; tests implement it with a mock.
 */
export interface ModelHandle {
  generate(prompt: string): Promise<ModelCallResult>;
}
