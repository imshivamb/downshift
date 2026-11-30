# Downshift

**Firebase gives you a hybrid switch. Downshift gives you a hybrid brain.**

Downshift is an open-source smart router for [Firebase AI Logic](https://firebase.google.com/docs/ai-logic) hybrid inference. For every request it decides whether the prompt runs free on-device (Gemini Nano in Chrome) or in the cloud (Gemini). It checks on-device answers before they're used and learns from cloud spot-checks, so quality holds while cost drops.

The repo ships two things under one name:

- **Downshift SDK** (`@imshivamb/downshift` and `@imshivamb/downshift-firebase`): the router, a layer over the Firebase AI Logic hybrid SDK.
- **Downshift app** (`apps/downshift`): a reply assistant for small online sellers, built on the SDK. Studio Meera, a demo clothing shop on Instagram, comes preloaded.

Built for the [#BuildHybridAI](https://firebasehybridaihackathon.devpost.com/) hackathon.

## What the app does

- **Inbox.** Customer messages from Instagram, WhatsApp and email, in English, Hinglish and Hindi, tagged with intent, priority and language. A demo stream replays a day of 51 messages at 1x or 5x.
- **A reply for every message**, drafted from the shop's own catalog, size chart and policies. Copy, edit, regenerate, mark as sent; seller edits are kept as a quality signal.
- **A route badge on every reply**: `On-device · free`, `Cloud · refund request`, `Cloud · Hindi message`, `Cloud · double-checked size`. Hover for timings, fact checks, tokens, cost avoided and the router's score.
- **Instant draft.** When a message goes to the cloud, Gemini Nano's draft appears at once and blurs into the cloud reply when it arrives.
- **Cascade.** On-device replies are fact-checked (prices, sizes, delivery times, policies, numbers that appear nowhere in the shop details). A failed check shows "Double-checking with cloud…" and the cloud rewrites it.
- **Spam** gets no reply at all, so the catalog never goes to spammers.
- **Offline.** Everything drafts on-device; replies that would normally need the cloud are flagged "Review before sending" and redrafted when the connection is back.
- **Privacy pin.** Messages with a phone number, email or address are answered on-device only and never sent to the cloud.
- **Learning.** The cloud grades a sample of on-device replies. Question types Nano gets right stay on the laptop; types it gets wrong go to the cloud more often. The Learning screen shows it per question type.
- **Live tuning.** Routing thresholds and sample rates come from Remote Config. Publish a new value in the console and the next message uses it, no redeploy.
- **Lab.** Runs a hand-labeled dataset through all-cloud, all-on-device and Downshift in the browser and compares them.
- **Savings strip.** Messages handled, % on this laptop, cloud calls, reply time and spot-check pass rate, updating live.

## How the router works

```text
message ──► 1. Rules ──► 2. Triage ──► 3. Decide ──► 4. Execute ──► 5. Verify
            (no model)   (Nano, JSON)  (score vs     (device, or     (fact checks;
             language,    intent,       threshold,    cloud + Nano    fail → cascade
             keywords,    complexity,   learned per   instant draft)  to cloud)
             length,      sentiment     question
             offline,                   type)
             privacy
```

1. **Rules**, no model call: language outside Nano's set (Chrome's Language Detector), refund and legal keywords, long or many-question messages, offline, privacy pins, the remote kill switch.
2. **Triage** by Gemini Nano: intent, complexity 1–5 and sentiment, as JSON. In the default merged mode, triage and the reply come from **one streamed Nano call**: the route is decided as soon as the classification fields stream in, before the reply is written, so a cloud-bound message starts its cloud call right away while Nano keeps writing the instant draft.
3. **Decide**: a score from the triage signals and the bucket's learned pass rate, against a threshold from Remote Config adjusted by spot-check learning.
4. **Execute** on the chosen side. Cloud routes show Nano's reply as an instant draft meanwhile.
5. **Verify** on-device answers with the task's checks; a failure cascades to the cloud.

Every model call goes through Firebase AI Logic hybrid inference with explicit `ONLY_ON_DEVICE` / `ONLY_IN_CLOUD` modes, and Downshift reports where each answer actually ran from the SDK's `inferenceSource`.

**Spot-check learning.** A share of on-device answers (`ds_spotcheck_rate`) is graded in the background by cloud Gemini against a rubric ([eval/rubric.md](eval/rubric.md)): correct, complete, on-policy, tone, scored 1–5. Each grade updates the pass rate of the answer's bucket (`task:intent:complexity`) and its question type (`task:intent`). A type below the quality target raises its threshold, a strong one lowers it. Narrow buckets learn from their question type until they have enough grades of their own. Privacy-pinned answers are never graded.

## Firebase products used

| Product                     | Use                                                                                                   |
| --------------------------- | ----------------------------------------------------------------------------------------------------- |
| AI Logic (hybrid inference) | Every AI call: Gemini Nano on-device, Gemini in the cloud, via the Gemini Developer API               |
| App Check                   | reCAPTCHA Enterprise on the web app; debug tokens for local runs                                      |
| Remote Config               | Thresholds, spot-check rate, quality target, keywords, prices, models, kill switch, real-time updates |
| Firestore                   | Anonymous spot-check counters per bucket. Never message text                                          |
| Authentication              | Anonymous sign-in, so only signed-in clients can increment counters                                   |
| Hosting                     | The hosted app                                                                                        |

## Try it

**Hosted app:** https://downshift-hybrid.web.app

Use desktop Chrome. Without Gemini Nano the app still works in cloud-only mode and says so; to see on-device routing, turn Nano on:

1. Chrome 139 or later on desktop, with about 22 GB of free disk.
2. Open `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, set it to **Enabled**, relaunch.
3. Open `chrome://on-device-internals` and check the model status. If it isn't downloaded, the app's first screen offers a **Download Gemini Nano** button with progress.
4. Open the app and click **Use demo shop**, then **Play live**.

The demo runs on the Gemini Developer API free tier, so cloud latency can vary; on-device latency doesn't depend on that.

## Results

Measured with the Lab (`/lab`) in Chrome with Gemini Nano, on 32 hand-labeled messages ([eval/dataset/messages.json](eval/dataset/messages.json)).

_Results table added after the final Lab run._

## Run it locally

Requires Node 22+, pnpm 11 and a Firebase project.

```bash
pnpm install
cp apps/downshift/.env.example apps/downshift/.env.local   # fill in, see below
pnpm dev                                                   # http://localhost:5173
```

Set up the Firebase project once:

1. **Web app:** Project settings → Your apps → add a Web app. Copy its config into `apps/downshift/.env.local`.
2. **AI Logic:** Build → AI Logic → Get started → **Gemini Developer API**.
3. **App Check:** App Check → Apps → your web app → **reCAPTCHA Enterprise** → paste the site key into `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY`. For local runs, leave `VITE_APPCHECK_DEBUG_TOKEN` empty: the browser console prints a debug token on first load. Add it under App Check → Apps → ⋮ → **Manage debug tokens**, then put it in `.env.local` to keep it.
4. **Remote Config:** from the repo root, run `firebase deploy --only remoteconfig` to import [the template](firebase/remoteconfig.template.json). Set `ds_cloud_model`, `ds_grader_model` and the `ds_price_*` values in the console; Downshift never hardcodes model names or prices.
5. **Firestore and Auth:** create a Firestore database, enable **Anonymous** sign-in, and run `firebase deploy --only firestore:rules` from the repo root.

Without step 5 the app works; only the anonymous counters are skipped. `/dev` (dev builds only) has a router playground with per-call timings.

## iOS app

`apps/ios` is the same Downshift inbox for iPhone, built with SwiftUI on Apple's Foundation Models and Firebase AI Logic. It runs the same router: rules, on-device triage with structured output (`@Generable`), a score against the Remote Config threshold, on-device replies from Apple's model, cloud replies from Gemini through Firebase AI Logic (`GeminiLanguageModel` in a Foundation Models `LanguageModelSession`) with an instant on-device draft meanwhile, and fact checks that cascade to the cloud. It reads the same Remote Config parameters, so one console change tunes both apps.

Run it (free, no paid Apple developer account needed for the Simulator):

1. Xcode 27 or later, on a Mac with Apple Intelligence turned on (the Simulator uses the Mac's on-device model).
2. In the Firebase console, add an iOS app with bundle ID `dev.downshift.app` and save its `GoogleService-Info.plist` to `apps/ios/Downshift/`.
3. In `apps/ios`, run `xcodegen generate` (`brew install xcodegen`) so the project includes the plist, then open `Downshift.xcodeproj`, pick an iPhone simulator and Run. The App Check debug token prints in the Xcode console: add it under App Check → Apps → the iOS app → Manage debug tokens.
4. Make sure `ds_cloud_model` is set in Remote Config.

## Use the SDK

```ts
import { createDownshift } from '@imshivamb/downshift';
import {
  initDownshiftFirebase,
  createFirebaseAdapter,
  createRemoteConfigSource,
} from '@imshivamb/downshift-firebase';

const fb = initDownshiftFirebase({ firebaseConfig, recaptchaEnterpriseSiteKey });
const rc = await createRemoteConfigSource(fb.app);

const ds = createDownshift({
  adapter: createFirebaseAdapter(fb.ai, { cloudModel: rc.cloudModel, graderModel: rc.graderModel }),
  config: rc, // thresholds, rates and prices from Remote Config, read per request
  tasks: {
    reply: {
      system: 'You reply to customers of a small online shop…',
      checks: [requiredPrice, noRefundPromises], // fail → cascade to the cloud
      skipIntents: ['spam'],
    },
  },
});

ds.on('draft', (d) => showDraft(d.text)); // instant Nano draft on cloud routes
const res = await ds.run('reply', { input: message, context: shopFacts });
res.text; //  the answer
res.route; // 'device' | 'cloud' | 'device->cloud' (cascade) | 'cloud->device' (fallback)
res.reason; // e.g. 'rule:keyword=refund', 'triage:score=0.85>=0.60', 'cascade:policy-facts'
res.servedBy; // 'ON_DEVICE' | 'IN_CLOUD', from inferenceSource
```

React apps get a live dashboard in one line with `@imshivamb/downshift-react`:

```tsx
import { DownshiftDashboard } from '@imshivamb/downshift-react';

<DownshiftDashboard ds={ds} />; // requests, % on-device, cascades, cost avoided, p50 by route, spot-checks
```

`useDownshiftStats(ds)` gives the same numbers for a custom view.

The core package is pure TypeScript with no runtime dependencies; the router is unit tested against a scripted fake model (`pnpm test`).

## Repo layout

| Path                | Package                              | What                                                                       |
| ------------------- | ------------------------------------ | -------------------------------------------------------------------------- |
| `packages/core`     | `@imshivamb/downshift`               | Router: rules, triage, decide, verify, cascade, spot-check learning, costs |
| `packages/firebase` | `@imshivamb/downshift-firebase`      | Firebase AI Logic adapter, Remote Config source, Firestore counters        |
| `packages/react`    | `@imshivamb/downshift-react`         | `useDownshiftStats` and `<DownshiftDashboard />`                           |
| `apps/downshift`    | `@imshivamb/downshift-app` (private) | The seller app (Vite, React, Tailwind, Dexie)                              |
| `eval/`             |                                      | Lab dataset and grading rubric                                             |
| `firebase/`         |                                      | Hosting config, Firestore rules, Remote Config template                    |

## Privacy

Messages, replies, the shop profile and everything Downshift learns are stored in the browser's IndexedDB. Firestore only receives anonymous counters (`n`, `passes`) per routing bucket, and its rules reject anything else. Cloud replies and spot-checks send the message and the shop details to Gemini through Firebase AI Logic; messages with personal details can be kept on-device entirely.

## License

[Apache-2.0](LICENSE)
