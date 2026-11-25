import { initDownshiftFirebase, type DownshiftFirebase } from '@imshivamb/downshift-firebase';

const env = import.meta.env;

const REQUIRED = {
  VITE_FIREBASE_API_KEY: env.VITE_FIREBASE_API_KEY,
  VITE_FIREBASE_AUTH_DOMAIN: env.VITE_FIREBASE_AUTH_DOMAIN,
  VITE_FIREBASE_PROJECT_ID: env.VITE_FIREBASE_PROJECT_ID,
  VITE_FIREBASE_APP_ID: env.VITE_FIREBASE_APP_ID,
  VITE_RECAPTCHA_ENTERPRISE_SITE_KEY: env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY,
} as const;

export type FirebaseInit =
  | { ok: true; fb: DownshiftFirebase; debugToken: 'provided' | 'generated' | 'off' }
  | { ok: false; missing: string[] };

let cached: FirebaseInit | undefined;

/** Initializes Firebase once from Vite env vars. */
export function getFirebase(): FirebaseInit {
  if (cached) return cached;

  const missing = Object.entries(REQUIRED)
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length) return (cached = { ok: false, missing });

  // Debug provider only in dev builds; production uses real reCAPTCHA Enterprise attestation.
  const debugToken = import.meta.env.DEV ? env.VITE_APPCHECK_DEBUG_TOKEN || true : undefined;

  const fb = initDownshiftFirebase({
    firebaseConfig: {
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: env.VITE_FIREBASE_APP_ID,
    },
    recaptchaEnterpriseSiteKey: env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY!,
    appCheckDebugToken: debugToken,
    // Only needed when replay protection is on in the console.
    limitedUseAppCheckTokens: env.VITE_APPCHECK_LIMITED_USE === 'true',
  });

  return (cached = {
    ok: true,
    fb,
    debugToken: debugToken === undefined ? 'off' : debugToken === true ? 'generated' : 'provided',
  });
}
