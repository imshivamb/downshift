import type { DownshiftConfig, LanguageDetector, Privacy, Side } from './types';

export interface RulesInput {
  privacy: Privacy;
  pinned: Side | undefined;
  /** Raw user input (language is detected on this, not on context). */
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
}

const baseLanguage = (code: string) => code.toLowerCase().split('-')[0]!;

/**
 * Stage 1: cheap rules, no model call. Returns a settled route or null to continue
 * to triage. Order matters; earlier rules win:
 *
 * 1. privacy device-only  -> device (never cloud, whatever else is true)
 * 2. offline              -> device (cloud is unreachable)
 * 3. kill switch          -> cloud
 * 4. device unavailable   -> cloud
 * 5. pinned route         -> pinned side
 * 6. over token budget    -> cloud
 * 7. unsupported language -> cloud
 */
export async function applyRules(r: RulesInput): Promise<RuleOutcome | null> {
  if (r.privacy === 'device-only') return { side: 'device', reason: 'rule:privacy=device-only' };
  if (!r.online) return { side: 'device', reason: 'rule:offline' };
  if (r.config.deviceKillSwitch) return { side: 'cloud', reason: 'rule:kill-switch' };
  if (!(await r.deviceAvailable())) return { side: 'cloud', reason: 'rule:device-unavailable' };
  if (r.pinned) return { side: r.pinned, reason: `rule:pinned=${r.pinned}` };
  if (r.promptTokens > r.config.maxDeviceInputTokens) {
    return {
      side: 'cloud',
      reason: `rule:tokens=${r.promptTokens}>${r.config.maxDeviceInputTokens}`,
    };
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
      if (!supported.includes(lang)) return { side: 'cloud', reason: `rule:language=${lang}` };
    }
  }
  return null;
}
