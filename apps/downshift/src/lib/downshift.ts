import {
  createDownshift,
  MemoryStatsStore,
  type Downshift,
  type WarmUpResult,
} from '@imshivamb/downshift';
import {
  createFirebaseAdapter,
  createRemoteConfigSource,
  type DownshiftFirebase,
  type FirebaseModelAdapter,
  type RemoteConfigSource,
  type ThinkingCheck,
} from '@imshivamb/downshift-firebase';
import { getFirebase } from './firebase';
import { chromeLanguageDetector } from './language';
import { SELLER_INTENTS, TASKS } from './tasks';

export interface Runtime {
  fb: DownshiftFirebase;
  rc: RemoteConfigSource;
  adapter: FirebaseModelAdapter;
  ds: Downshift<typeof TASKS>;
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

/** Creates Firebase, Remote Config, the adapter and the router once. */
export function getRuntime(): Promise<Runtime> {
  return (runtime ??= (async () => {
    const init = getFirebase();
    if (!init.ok) throw new Error(`Firebase config missing: ${init.missing.join(', ')}`);
    const rc = await createRemoteConfigSource(init.fb.app);
    const adapter = createFirebaseAdapter(init.fb.ai, {
      cloudModel: rc.cloudModel,
      cloudThinking: () => thinkingOverride ?? rc.cloudThinking(),
      cloudHedgeMs: rc.cloudHedgeMs,
      appCheck: init.fb.appCheck,
    });
    const languageDetector = chromeLanguageDetector();
    const ds = createDownshift({
      adapter,
      config: rc,
      stats: new MemoryStatsStore(),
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
    const thinkingCheck = rc.ready
      .then(() => adapter.validateThinking())
      .catch((e: unknown) => ({
        model: rc.cloudModel() || 'sdk-default',
        setting: rc.cloudThinking(),
        ok: true,
        error: e instanceof Error ? e.message : String(e),
      }));
    return { fb: init.fb, rc, adapter, ds, warm, thinkingCheck };
  })());
}
