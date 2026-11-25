# Downshift

**Firebase gives you a hybrid switch. Downshift gives you a hybrid brain.**

Downshift is an open-source smart router for [Firebase AI Logic](https://firebase.google.com/docs/ai-logic) hybrid inference. Per request, it decides whether a prompt runs free on-device (Gemini Nano in Chrome) or in the cloud (Gemini), and learns from cloud spot-checks so quality holds while cost drops.

The repo ships two things under one name:

- **Downshift SDK** (`@imshivamb/downshift`): the router, a drop-in layer over the Firebase AI Logic hybrid SDK.
- **Downshift app** (`apps/downshift`): a customer-message assistant for small online sellers, built on the SDK.

> 🚧 Work in progress for the #BuildHybridAI hackathon.

## Repo layout

| Path                | Package                              | What                                                                |
| ------------------- | ------------------------------------ | ------------------------------------------------------------------- |
| `packages/core`     | `@imshivamb/downshift`               | Router logic, pure TypeScript, no framework deps                    |
| `packages/firebase` | `@imshivamb/downshift-firebase`      | Firebase AI Logic adapter (hybrid models, App Check, Remote Config) |
| `packages/react`    | `@imshivamb/downshift-react`         | React bindings                                                      |
| `apps/downshift`    | `@imshivamb/downshift-app` (private) | Vite + React seller app                                             |
| `eval/`             |                                      | Evaluation dataset and rubric                                       |
| `firebase/`         |                                      | Hosting config, Firestore rules, Remote Config template             |

## Quick start

```bash
pnpm install
cp apps/downshift/.env.example apps/downshift/.env.local   # fill in Firebase config
pnpm dev                                               # http://localhost:5173
```

Requires Node 22+, pnpm 11, and Chrome with Gemini Nano for on-device inference.

The demo runs on the Gemini Developer API free tier, so cloud latency can vary; on-device latency doesn't depend on that.

Full setup (Chrome flags, App Check debug token) is coming.

## License

[Apache-2.0](LICENSE)
