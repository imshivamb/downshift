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

  describe('pre-routing of hard input', () => {
    it('routes hard keywords to cloud with a draft, matching at word starts', async () => {
      expect(await applyRules(base({ input: 'I want a REFUND now' }))).toEqual({
        side: 'cloud',
        reason: 'rule:keyword=refund',
        draft: true,
      });
      expect((await applyRules(base({ input: 'Paisa wapas karo' })))?.reason).toBe(
        'rule:keyword=paisa wapas',
      );
      expect((await applyRules(base({ input: 'order cancelled?' })))?.reason).toBe(
        'rule:keyword=cancel',
      );
      // "cancel" inside another word is not a match
      expect(await applyRules(base({ input: 'Is the uncancelable plan ok' }))).toBeNull();
    });

    it('routes many questions to cloud; a run of ?? counts once', async () => {
      expect(await applyRules(base({ input: 'Size? Colour? Price?' }))).toEqual({
        side: 'cloud',
        reason: 'rule:questions=3',
        draft: true,
      });
      expect(await applyRules(base({ input: 'Why?? Really??' }))).toBeNull();
    });

    it('routes long input to cloud', async () => {
      expect(await applyRules(base({ input: 'a'.repeat(601) }))).toEqual({
        side: 'cloud',
        reason: 'rule:length=601',
        draft: true,
      });
      expect(await applyRules(base({ input: 'a'.repeat(600) }))).toBeNull();
    });

    it('can be switched off and reconfigured', async () => {
      const config = {
        ...DEFAULT_CONFIG,
        preRouteMaxChars: 0,
        preRouteMaxQuestions: 0,
        preRouteKeywords: ['wedding'],
      };
      expect(await applyRules(base({ config, input: `refund? ${'a'.repeat(900)}??` }))).toBeNull();
      expect((await applyRules(base({ config, input: 'For a Wedding' })))?.reason).toBe(
        'rule:keyword=wedding',
      );
    });

    it('checks keywords before questions, questions before length', async () => {
      const long = `refund? why? how? ${'a'.repeat(700)}`;
      expect((await applyRules(base({ input: long })))?.reason).toBe('rule:keyword=refund');
      expect((await applyRules(base({ input: `a? b? c? ${'x'.repeat(700)}` })))?.reason).toBe(
        'rule:questions=3',
      );
    });

    it('the token budget wins over pre-routing (no draft for oversized input)', async () => {
      expect(await applyRules(base({ input: 'refund', promptTokens: 5000 }))).toEqual({
        side: 'cloud',
        reason: 'rule:tokens=5000>1500',
      });
    });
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
        draft: true,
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
