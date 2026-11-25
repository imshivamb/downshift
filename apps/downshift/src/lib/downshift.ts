import { createDownshift, MemoryStatsStore, type Downshift } from '@imshivamb/downshift';
import {
  createFirebaseAdapter,
  createRemoteConfigSource,
  type DownshiftFirebase,
  type FirebaseModelAdapter,
  type RemoteConfigSource,
} from '@imshivamb/downshift-firebase';
import { getFirebase } from './firebase';
import { SELLER_INTENTS, TASKS } from './tasks';

export interface Runtime {
  fb: DownshiftFirebase;
  rc: RemoteConfigSource;
  adapter: FirebaseModelAdapter;
  ds: Downshift<typeof TASKS>;
}

let runtime: Promise<Runtime> | undefined;

/** Creates Firebase, Remote Config, the adapter and the router once. */
export function getRuntime(): Promise<Runtime> {
  return (runtime ??= (async () => {
    const init = getFirebase();
    if (!init.ok) throw new Error(`Firebase config missing: ${init.missing.join(', ')}`);
    const rc = await createRemoteConfigSource(init.fb.app);
    const adapter = createFirebaseAdapter(init.fb.ai, { cloudModel: rc.cloudModel });
    const ds = createDownshift({
      adapter,
      config: rc,
      stats: new MemoryStatsStore(),
      tasks: TASKS,
      intents: SELLER_INTENTS,
      deviceLanguages: ['en'],
      isOnline: () => navigator.onLine,
    });
    return { fb: init.fb, rc, adapter, ds };
  })());
}
