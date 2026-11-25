import { initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider, type AppCheck } from 'firebase/app-check';
import { getAI, GoogleAIBackend, type AI } from 'firebase/ai';

export interface DownshiftFirebaseOptions {
  /** Standard Firebase web config (apiKey, projectId, appId, ...). */
  firebaseConfig: FirebaseOptions;
  /** reCAPTCHA Enterprise site key registered with App Check. */
  recaptchaEnterpriseSiteKey: string;
  /**
   * App Check debug token for local development and judges' machines.
   * - a string: use this registered debug token
   * - `true`: let the SDK generate one and print it to the console so you can register it
   * - undefined: no debug provider (production)
   */
  appCheckDebugToken?: string | true;
  /**
   * Use limited-use App Check tokens for AI Logic. Needed only when replay protection is
   * on in the console; each AI call then fetches a fresh token, which adds latency.
   * Default false: AI Logic uses normal cached App Check tokens.
   */
  limitedUseAppCheckTokens?: boolean;
}

export interface DownshiftFirebase {
  app: FirebaseApp;
  appCheck: AppCheck;
  ai: AI;
  /** Whether AI Logic was set up with limited-use tokens. Fixed at init. */
  limitedUseAppCheckTokens: boolean;
}

declare global {
  // Read by the App Check SDK before initializeAppCheck().
  var FIREBASE_APPCHECK_DEBUG_TOKEN: string | boolean | undefined;
}

/**
 * Initializes Firebase, App Check (reCAPTCHA Enterprise) and AI Logic (Gemini Developer API).
 *
 * App Check tokens for AI Logic are normal cached tokens unless `limitedUseAppCheckTokens`
 * is set (only needed with replay protection). The choice can't change after init.
 */
export function initDownshiftFirebase(options: DownshiftFirebaseOptions): DownshiftFirebase {
  const app = initializeApp(options.firebaseConfig);

  if (options.appCheckDebugToken !== undefined) {
    globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN = options.appCheckDebugToken;
  }

  const appCheck = initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(options.recaptchaEnterpriseSiteKey),
    isTokenAutoRefreshEnabled: true,
  });

  const limitedUseAppCheckTokens = options.limitedUseAppCheckTokens ?? false;
  const ai = getAI(app, {
    backend: new GoogleAIBackend(),
    useLimitedUseAppCheckTokens: limitedUseAppCheckTokens,
  });

  return { app, appCheck, ai, limitedUseAppCheckTokens };
}
