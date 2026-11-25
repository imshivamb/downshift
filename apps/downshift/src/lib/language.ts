import type { LanguageDetector } from '@imshivamb/downshift';

interface ChromeDetection {
  detectedLanguage: string;
  confidence: number;
}
interface ChromeDetector {
  detect(text: string): Promise<ChromeDetection[]>;
}
interface ChromeLanguageDetectorApi {
  availability(): Promise<string>;
  create(): Promise<ChromeDetector>;
}

/**
 * Downshift LanguageDetector on Chrome's built-in Language Detector API. Returns
 * undefined (no opinion) when the API is missing, the text is short, or confidence is low,
 * so the language rule only fires when Chrome is sure. Romanized Hindi (Hinglish) usually
 * reads as English or low-confidence; keyword pre-routing catches those messages instead.
 */
export function chromeLanguageDetector({
  minConfidence = 0.7,
  minChars = 20,
}: { minConfidence?: number; minChars?: number } = {}): LanguageDetector | undefined {
  const api = (globalThis as { LanguageDetector?: ChromeLanguageDetectorApi }).LanguageDetector;
  if (!api) return undefined;
  let detector: Promise<ChromeDetector | null> | null = null;
  const get = () =>
    (detector ??= (async () => {
      try {
        if ((await api.availability()) === 'unavailable') return null;
        return await api.create();
      } catch {
        return null;
      }
    })());

  return {
    async detect(text) {
      if (text.trim().length < minChars) return undefined;
      const d = await get();
      if (!d) return undefined;
      const [top] = await d.detect(text);
      if (!top || top.detectedLanguage === 'und' || top.confidence < minConfidence)
        return undefined;
      return top.detectedLanguage;
    },
  };
}
