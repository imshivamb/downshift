import type { DownshiftConfig, LanguageDetector, Privacy, Side } from './types';

export interface RulesInput {
  privacy: Privacy;
  pinned: Side | undefined;
  /** Raw user input (pre-routing looks at this, not at context). */
  input: string;
  /** Estimated tokens of the full device prompt (system + context + input). */
  promptTokens: number;
  config: DownshiftConfig;
  online: boolean;
  /** Cached device availability. Only awaited when a rule needs it. */
  deviceAvailable: () => Promise<boolean>;
  languageDetector?: LanguageDetector;
  /** Base language codes the device model handles well, e.g. ['en']. */
  deviceLanguages: readonly string[];
}

export interface RuleOutcome {
  side: Side;
  reason: string;
  /**
   * True for pre-routes of clearly hard input: the device is fine, the message isn't.
   * Downshift still runs a device draft in parallel so text shows instantly.
   */
  draft?: boolean;
}

const baseLanguage = (code: string) => code.toLowerCase().split('-')[0]!;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** First keyword found in `text`, matched at a word start, case-insensitively. */
export function findKeyword(text: string, keywords: readonly string[]): string | null {
  for (const kw of keywords) {
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(kw.toLowerCase())}`, 'u');
    if (re.test(text.toLowerCase())) return kw;
  }
  return null;
}

/** Number of questions asked. A run like "??" counts once. */
export function countQuestions(text: string): number {
  return text.match(/[?？]+/g)?.length ?? 0;
}

/**
 * Stage 1: cheap rules, no model call. Returns a settled route or null to continue
 * to classification. Order matters; earlier rules win:
 *
 * 1. privacy device-only  -> device (never cloud, whatever else is true)
 * 2. offline              -> device (cloud is unreachable)
 * 3. kill switch          -> cloud
 * 4. device unavailable   -> cloud
 * 5. pinned route         -> pinned side
 * 6. over token budget    -> cloud (too big for the device model)
 * Pre-routing of clearly hard input (cloud, with a device draft):
 * 7. hard keyword         -> cloud
 * 8. many questions       -> cloud
 * 9. long input           -> cloud
 * 10. unsupported language -> cloud
 */
export async function applyRules(r: RulesInput): Promise<RuleOutcome | null> {
  const c = r.config;
  if (r.privacy === 'device-only') return { side: 'device', reason: 'rule:privacy=device-only' };
  if (!r.online) return { side: 'device', reason: 'rule:offline' };
  if (c.deviceKillSwitch) return { side: 'cloud', reason: 'rule:kill-switch' };
  if (!(await r.deviceAvailable())) return { side: 'cloud', reason: 'rule:device-unavailable' };
  if (r.pinned) return { side: r.pinned, reason: `rule:pinned=${r.pinned}` };
  if (r.promptTokens > c.maxDeviceInputTokens) {
    return { side: 'cloud', reason: `rule:tokens=${r.promptTokens}>${c.maxDeviceInputTokens}` };
  }

  const keyword = findKeyword(r.input, c.preRouteKeywords);
  if (keyword) return { side: 'cloud', reason: `rule:keyword=${keyword}`, draft: true };

  const questions = countQuestions(r.input);
  if (c.preRouteMaxQuestions > 0 && questions >= c.preRouteMaxQuestions) {
    return { side: 'cloud', reason: `rule:questions=${questions}`, draft: true };
  }

  const length = r.input.trim().length;
  if (c.preRouteMaxChars > 0 && length > c.preRouteMaxChars) {
    return { side: 'cloud', reason: `rule:length=${length}`, draft: true };
  }

  if (r.languageDetector) {
    let detected: string | undefined;
    try {
      detected = await r.languageDetector.detect(r.input);
    } catch {
      detected = undefined; // a failing detector must not block the request
    }
    if (detected) {
      const lang = baseLanguage(detected);
      const supported = r.deviceLanguages.map(baseLanguage);
      if (!supported.includes(lang)) {
        return { side: 'cloud', reason: `rule:language=${lang}`, draft: true };
      }
    }
  }
  return null;
}
