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
 * Languages normally written in a non-Latin script. Chrome often labels romanized text
 * in these (Hinglish: "dupatta kitne ka hai?") with the language itself, e.g. "hi".
 */
const NON_LATIN_SCRIPT =
  /^(hi|mr|ne|sa|bn|as|gu|pa|or|ta|te|kn|ml|si|ur|ar|fa|ps|he|yi|ru|uk|bg|sr|mk|be|el|hy|ka|th|lo|km|my|zh|ja|ko|am)$/;

/** True when the text has letters and every one of them is Latin. */
const latinOnly = (text: string) => /\p{L}/u.test(text) && !/[^\p{Script=Latin}\P{L}]/u.test(text);

/**
 * The language of a message for routing. Romanized text tagged with a language that
 * isn't written in Latin letters is code-mixed (Hinglish and the like), which Nano
 * handles in the customer's own style, so it returns undefined: no language rule.
 */
export function routingLanguage(detected: string, text: string): string | undefined {
  const base = detected.toLowerCase().split('-');
  if (base.includes('latn') && base[0] !== 'en') return undefined;
  if (NON_LATIN_SCRIPT.test(base[0]!) && latinOnly(text)) return undefined;
  return detected;
}

/**
 * Downshift LanguageDetector on Chrome's built-in Language Detector API. Returns
 * undefined (no opinion) when the API is missing, the text is short, confidence is low,
 * or the message is romanized Hindi (see routingLanguage), so the language rule only
 * fires for text Chrome is sure about, like Devanagari Hindi.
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
      return routingLanguage(top.detectedLanguage, text);
    },
  };
}
