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
}

export interface DownshiftFirebase {
  app: FirebaseApp;
  appCheck: AppCheck;
  ai: AI;
}

declare global {
  // Read by the App Check SDK before initializeAppCheck().
  var FIREBASE_APPCHECK_DEBUG_TOKEN: string | boolean | undefined;
}

/**
 * Initializes Firebase, App Check (reCAPTCHA Enterprise) and AI Logic (Gemini Developer API).
 *
 * AI Logic is configured with limited-use App Check tokens, which are what
 * replay protection on AI Logic expects.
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

  const ai = getAI(app, {
    backend: new GoogleAIBackend(),
    useLimitedUseAppCheckTokens: true,
  });

  return { app, appCheck, ai };
}
