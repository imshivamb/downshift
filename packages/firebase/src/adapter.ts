import {
  getGenerativeModel,
  InferenceMode,
  InferenceSource,
  type AI,
  type GenerativeModel,
  type HybridParams,
  type LanguageModelCreateOptions,
} from 'firebase/ai';
import type {
  ModelAdapter,
  ModelRequest,
  ModelResponse,
  ServedBy,
  Side,
} from '@imshivamb/downshift';
import { checkDeviceAvailability, DEVICE_CREATE_OPTIONS, type DeviceAvailability } from './device';

export interface FirebaseAdapterOptions {
  /**
   * Cloud model name, read on every call so Remote Config changes apply without a reload.
   * Empty means the Firebase SDK's own hybrid default. Downshift never hardcodes one.
   */
  cloudModel?: () => string;
  /** On-device session options. Default: English text in and out. */
  deviceCreateOptions?: LanguageModelCreateOptions;
}

export interface FirebaseModelAdapter extends ModelAdapter {
  /** Starts (or attaches to) the Gemini Nano download. Call from a user gesture. */
  initializeDeviceModel(onProgress?: (progress: number) => void): Promise<void>;
  /** Raw Prompt API availability, for onboarding UI. */
  deviceAvailability(): Promise<DeviceAvailability>;
}

const toServedBy = (source: string | undefined): ServedBy =>
  source === InferenceSource.ON_DEVICE ? 'ON_DEVICE' : 'IN_CLOUD';

function modeFor(side: Side, allowFallback: boolean): InferenceMode {
  if (side === 'device')
    return allowFallback ? InferenceMode.PREFER_ON_DEVICE : InferenceMode.ONLY_ON_DEVICE;
  return allowFallback ? InferenceMode.PREFER_IN_CLOUD : InferenceMode.ONLY_IN_CLOUD;
}

/**
 * ModelAdapter over Firebase AI Logic hybrid inference.
 *
 * - side 'device' -> PREFER_ON_DEVICE (ONLY_ON_DEVICE when fallback is not allowed)
 * - side 'cloud'  -> PREFER_IN_CLOUD
 *
 * The SDK ignores `systemInstruction` and per-request generationConfig on-device, so the
 * system prompt goes into the Prompt API session as an `initialPrompts` system message and
 * the schema into `responseConstraint`. Those are per model instance, so instances are
 * cached by (mode, cloud model, system, schema). In the cloud, system and schema are sent
 * per request.
 */
export function createFirebaseAdapter(
  ai: AI,
  opts: FirebaseAdapterOptions = {},
): FirebaseModelAdapter {
  const createOptions = opts.deviceCreateOptions ?? DEVICE_CREATE_OPTIONS;
  const cloudModelName = opts.cloudModel ?? (() => '');
  const cache = new Map<string, GenerativeModel>();

  function modelFor(mode: InferenceMode, system: string, schema: object | undefined) {
    const cloudModel = cloudModelName();
    const key = JSON.stringify([mode, cloudModel, system, schema ?? null]);
    let model = cache.get(key);
    if (!model) {
      const params: HybridParams = {
        mode,
        onDeviceParams: {
          createOptions: {
            ...createOptions,
            ...(system
              ? { initialPrompts: [{ role: 'system', content: [{ type: 'text', value: system }] }] }
              : {}),
          },
          ...(schema ? { promptOptions: { responseConstraint: schema } } : {}),
        },
      };
      // inCloudParams without a model throws NO_MODEL, so omit it to get the SDK default.
      if (cloudModel) params.inCloudParams = { model: cloudModel };
      model = getGenerativeModel(ai, params);
      cache.set(key, model);
    }
    return model;
  }

  return {
    async run(side: Side, req: ModelRequest): Promise<ModelResponse> {
      const model = modelFor(modeFor(side, req.allowFallback ?? true), req.system, req.schema);
      const start = performance.now();
      const { response } = await model.generateContent({
        contents: [{ role: 'user', parts: [{ type: 'text', text: req.prompt }] }],
        ...(req.system ? { systemInstruction: req.system } : {}),
        ...(req.schema
          ? {
              generationConfig: {
                responseMimeType: 'application/json',
                responseJsonSchema: req.schema as unknown as Record<string, unknown>,
              },
            }
          : {}),
      });
      const latencyMs = performance.now() - start;
      const usage = response.usageMetadata;
      return {
        text: response.text(),
        servedBy: toServedBy(response.inferenceSource),
        latencyMs,
        ...(usage?.promptTokenCount !== undefined ? { inputTokens: usage.promptTokenCount } : {}),
        ...(usage?.candidatesTokenCount !== undefined
          ? { outputTokens: usage.candidatesTokenCount }
          : {}),
      };
    },

    async checkDevice() {
      return (await checkDeviceAvailability(createOptions)) === 'available';
    },

    deviceAvailability: () => checkDeviceAvailability(createOptions),

    initializeDeviceModel(onProgress) {
      return modelFor(InferenceMode.PREFER_ON_DEVICE, '', undefined).initializeDeviceModel(
        onProgress,
      );
    },
  };
}
