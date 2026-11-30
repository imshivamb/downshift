import { createDownshift, type Downshift, type WarmUpResult } from '@imshivamb/downshift';
import {
  createFirebaseAdapter,
  createRemoteConfigSource,
  createSpotCheckAggregate,
  type DownshiftFirebase,
  type SpotCheckAggregate,
  type FirebaseModelAdapter,
  type RemoteConfigSource,
  type ThinkingCheck,
} from '@imshivamb/downshift-firebase';
import { getFirebase } from './firebase';
import { chromeLanguageDetector } from './language';
import { DexieStatsStore } from './learning';
import { SELLER_INTENTS, TASKS } from './tasks';

export interface Runtime {
  fb: DownshiftFirebase;
  rc: RemoteConfigSource;
  adapter: FirebaseModelAdapter;
  ds: Downshift<typeof TASKS>;
  /** Anonymous spot-check counters in Firestore (no message text). */
  aggregate: SpotCheckAggregate;
  /** Background Nano warm-up started on load. Never rejects. */
  warm: Promise<WarmUpResult>;
  /** Background check that the cloud model accepts the thinking setting. Never rejects. */
  thinkingCheck: Promise<ThinkingCheck>;
}

let runtime: Promise<Runtime> | undefined;

/** Dev-only override of `ds_cloud_thinking`, so the playground can compare without a reload. */
let thinkingOverride: string | null = null;
export function setThinkingOverride(value: string | null) {
  thinkingOverride = value;
}

/**
 * The thinking probe costs one cloud call, so it runs only in dev builds and at most once
 * a day per (model, setting); the result is cached in localStorage. Production relies on
 * the adapter's per-call retry when a model rejects the setting.
 */
async function checkThinkingOncePerDay(
  adapter: FirebaseModelAdapter,
  rc: RemoteConfigSource,
): Promise<ThinkingCheck> {
  const model = rc.cloudModel() || 'sdk-default';
  const setting = rc.cloudThinking();
  if (!import.meta.env.DEV) return { model, setting, ok: true, error: 'not checked (production)' };
  const key = `downshift:thinking-check:${model}|${setting}`;
  const today = new Date().toISOString().slice(0, 10);
  try {
    const cached = JSON.parse(localStorage.getItem(key) ?? 'null') as
      (ThinkingCheck & { day: string }) | null;
    if (cached?.day === today) {
      if (!cached.ok) adapter.setThinkingRejected(setting);
      return { ...cached, error: cached.error ?? 'cached today' };
    }
  } catch {
    // unreadable cache: probe again
  }
  const result = await adapter.validateThinking().catch((e: unknown) => ({
    model,
    setting,
    ok: true,
    error: e instanceof Error ? e.message : String(e),
  }));
  try {
    localStorage.setItem(key, JSON.stringify({ ...result, day: today }));
  } catch {
    // storage full or blocked: fine, we'll probe again next load
  }
  return result;
}

/** Creates Firebase, Remote Config, the adapter and the router once. */
export function getRuntime(): Promise<Runtime> {
  return (runtime ??= (async () => {
    const init = getFirebase();
    if (!init.ok) throw new Error(`Firebase config missing: ${init.missing.join(', ')}`);
    const rc = await createRemoteConfigSource(init.fb.app);
    const adapter = createFirebaseAdapter(init.fb.ai, {
      cloudModel: rc.cloudModel,
      graderModel: rc.graderModel,
      cloudThinking: () => thinkingOverride ?? rc.cloudThinking(),
      cloudHedgeMs: rc.cloudHedgeMs,
      cloudHedgeTtftMs: rc.cloudHedgeTtftMs,
      appCheck: init.fb.appCheck,
    });
    const languageDetector = chromeLanguageDetector();
    const ds = createDownshift({
      adapter,
      config: rc,
      stats: new DexieStatsStore(),
      tasks: TASKS,
      intents: SELLER_INTENTS,
      deviceLanguages: ['en'],
      ...(languageDetector ? { languageDetector } : {}),
      isOnline: () => navigator.onLine,
    });

    // Neither blocks the UI. Warm-up loads Nano now so the first message doesn't pay for it.
    const warm = ds.warmUp().then((r) => {
      console.info(
        r.ok
          ? `[downshift] Nano warm-up done in ${Math.round(r.ms)} ms`
          : `[downshift] Nano warm-up skipped: ${r.reason}`,
      );
      return r;
    });
    // Every grade also counts toward the anonymous aggregate: bucket name and pass/fail only.
    const aggregate = createSpotCheckAggregate(init.fb.app);
    ds.on('spotcheck', (o) => {
      if (o.bucket && o.passed !== null) void aggregate.record(o.bucket, o.passed);
    });

    const thinkingCheck = rc.ready.then(() => checkThinkingOncePerDay(adapter, rc));
    return { fb: init.fb, rc, adapter, ds, aggregate, warm, thinkingCheck };
  })());
}
