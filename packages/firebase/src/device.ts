import type { LanguageModelCreateOptions } from 'firebase/ai';

/**
 * On-device session options shared by the hybrid model and the availability check.
 *
 * The Firebase SDK defaults to text + image input, which needs Chrome's multimodal
 * Prompt API flag. Downshift tasks are text-only, so we ask for English text in/out.
 * Availability must be checked with the same options the model will use.
 */
export const DEVICE_CREATE_OPTIONS: LanguageModelCreateOptions = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
};

/** Chrome Prompt API availability, plus 'no-api' when `LanguageModel` is absent. */
export type DeviceAvailability =
  'no-api' | 'unavailable' | 'downloadable' | 'downloading' | 'available';

interface PromptApiGlobal {
  availability(
    options?: LanguageModelCreateOptions,
  ): Promise<Exclude<DeviceAvailability, 'no-api'>>;
}

/** Checks whether Gemini Nano can run in this browser. Makes no model call. */
export async function checkDeviceAvailability(
  options: LanguageModelCreateOptions = DEVICE_CREATE_OPTIONS,
): Promise<DeviceAvailability> {
  const api = (globalThis as { LanguageModel?: PromptApiGlobal }).LanguageModel;
  if (!api) return 'no-api';
  return api.availability(options);
}
