import type { FirebaseApp } from 'firebase/app';
import {
  fetchAndActivate,
  getRemoteConfig,
  getValue,
  type RemoteConfig,
} from 'firebase/remote-config';

/** Subset of Remote Config keys needed so far. The full set lands in milestone 5. */
export interface DownshiftRemoteValues {
  cloudModel: string;
}

/**
 * Fetches and activates Remote Config. Only non-model, non-price defaults live in code;
 * model names and prices must come from the console.
 */
export async function loadRemoteValues(
  app: FirebaseApp,
  { minimumFetchIntervalMillis = 60_000 }: { minimumFetchIntervalMillis?: number } = {},
): Promise<{ remoteConfig: RemoteConfig; values: DownshiftRemoteValues }> {
  const remoteConfig = getRemoteConfig(app);
  remoteConfig.settings.minimumFetchIntervalMillis = minimumFetchIntervalMillis;
  remoteConfig.settings.fetchTimeoutMillis = 10_000;
  remoteConfig.defaultConfig = { ds_cloud_model: '' };
  await fetchAndActivate(remoteConfig);
  return {
    remoteConfig,
    values: { cloudModel: getValue(remoteConfig, 'ds_cloud_model').asString() },
  };
}
