import { describe, expect, it, vi } from 'vitest';
import { applyRules, DEFAULT_CONFIG, type RulesInput } from '../src';

const base = (over: Partial<RulesInput> = {}): RulesInput => ({
  privacy: 'normal',
  pinned: undefined,
  input: 'Is the blue shirt in stock?',
  promptTokens: 100,
  config: DEFAULT_CONFIG,
  online: true,
  deviceAvailable: async () => true,
  deviceLanguages: ['en'],
  ...over,
});

describe('applyRules', () => {
  it('returns null when no rule applies', async () => {
    expect(await applyRules(base())).toBeNull();
  });

  it('privacy device-only always goes to device, even with kill switch and offline', async () => {
    const deviceAvailable = vi.fn(async () => false);
    expect(
      await applyRules(
        base({
          privacy: 'device-only',
          online: false,
          config: { ...DEFAULT_CONFIG, deviceKillSwitch: true },
          pinned: 'cloud',
          deviceAvailable,
        }),
      ),
    ).toEqual({ side: 'device', reason: 'rule:privacy=device-only' });
    expect(deviceAvailable).not.toHaveBeenCalled();
  });

  it('offline goes to device, ahead of the kill switch', async () => {
    expect(
      await applyRules(
        base({ online: false, config: { ...DEFAULT_CONFIG, deviceKillSwitch: true } }),
      ),
    ).toEqual({ side: 'device', reason: 'rule:offline' });
  });

  it('kill switch goes to cloud without checking the device', async () => {
    const deviceAvailable = vi.fn(async () => true);
    expect(
      await applyRules(
        base({ config: { ...DEFAULT_CONFIG, deviceKillSwitch: true }, deviceAvailable }),
      ),
    ).toEqual({ side: 'cloud', reason: 'rule:kill-switch' });
    expect(deviceAvailable).not.toHaveBeenCalled();
  });

  it('device unavailable goes to cloud, ahead of a device pin', async () => {
    expect(
      await applyRules(base({ deviceAvailable: async () => false, pinned: 'device' })),
    ).toEqual({
      side: 'cloud',
      reason: 'rule:device-unavailable',
    });
  });

  it('pinned routes win over the token budget', async () => {
    expect(await applyRules(base({ pinned: 'cloud' }))).toEqual({
      side: 'cloud',
      reason: 'rule:pinned=cloud',
    });
    expect(await applyRules(base({ pinned: 'device', promptTokens: 99999 }))).toEqual({
      side: 'device',
      reason: 'rule:pinned=device',
    });
  });

  it('inputs over the token budget go to cloud; exactly at the budget does not', async () => {
    expect(await applyRules(base({ promptTokens: 1501 }))).toEqual({
      side: 'cloud',
      reason: 'rule:tokens=1501>1500',
    });
    expect(await applyRules(base({ promptTokens: 1500 }))).toBeNull();
  });

  describe('language', () => {
    const detector = (lang: string | undefined | Error) => ({
      detect: async () => {
        if (lang instanceof Error) throw lang;
        return lang;
      },
    });

    it('routes unsupported languages to cloud', async () => {
      expect(await applyRules(base({ languageDetector: detector('hi') }))).toEqual({
        side: 'cloud',
        reason: 'rule:language=hi',
      });
    });

    it('matches on base language, case-insensitively', async () => {
      expect(await applyRules(base({ languageDetector: detector('EN-us') }))).toBeNull();
      expect(
        await applyRules(
          base({ languageDetector: detector('es'), deviceLanguages: ['en', 'es-ES'] }),
        ),
      ).toBeNull();
    });

    it('ignores unknown language and detector errors', async () => {
      expect(await applyRules(base({ languageDetector: detector(undefined) }))).toBeNull();
      expect(await applyRules(base({ languageDetector: detector(new Error('x')) }))).toBeNull();
    });
  });
});
