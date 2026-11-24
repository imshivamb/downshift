import {
  getGenerativeModel,
  InferenceMode,
  type AI,
  type GenerativeModel,
  type HybridParams,
  type ModelParams,
} from 'firebase/ai';
import type { ModelCallResult, ModelHandle } from '@imshivamb/downshift';
import { timed } from '@imshivamb/downshift';
import { DEVICE_CREATE_OPTIONS } from './device';

export interface HybridModelsOptions {
  /**
   * Cloud model name, from Remote Config (`ds_cloud_model`). When empty, the Firebase
   * SDK's own hybrid default is used. Downshift never hardcodes model names.
   */
  cloudModel?: string;
  /** Extra in-cloud params (generationConfig, systemInstruction, ...). */
  inCloudParams?: Omit<ModelParams, 'model'>;
}

export interface HybridModels {
  /** PREFER_ON_DEVICE: Gemini Nano when available, cloud fallback otherwise. */
  deviceModel: GenerativeModel;
  /** PREFER_IN_CLOUD: Gemini in the cloud, on-device fallback when offline. */
  cloudModel: GenerativeModel;
}

function hybridParams(mode: InferenceMode, opts: HybridModelsOptions): HybridParams {
  const params: HybridParams = {
    mode,
    onDeviceParams: { createOptions: { ...DEVICE_CREATE_OPTIONS } },
  };
  // inCloudParams without `model` throws NO_MODEL, so only pass it when we have a name.
  if (opts.cloudModel) {
    params.inCloudParams = { ...opts.inCloudParams, model: opts.cloudModel };
  }
  return params;
}

/** Creates the two Firebase AI Logic hybrid model instances Downshift routes between. */
export function createHybridModels(ai: AI, opts: HybridModelsOptions = {}): HybridModels {
  return {
    deviceModel: getGenerativeModel(ai, hybridParams(InferenceMode.PREFER_ON_DEVICE, opts)),
    cloudModel: getGenerativeModel(ai, hybridParams(InferenceMode.PREFER_IN_CLOUD, opts)),
  };
}

/** Wraps a Firebase GenerativeModel as a core ModelHandle, recording inferenceSource. */
export function toModelHandle(model: GenerativeModel): ModelHandle {
  return {
    async generate(prompt: string): Promise<ModelCallResult> {
      const { value, latencyMs } = await timed(() => model.generateContent(prompt));
      return {
        text: value.response.text(),
        servedBy: value.response.inferenceSource,
        latencyMs,
      };
    },
  };
}
