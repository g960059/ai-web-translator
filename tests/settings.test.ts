import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  normalizeSettings,
  saveSettings,
  SETTINGS_STORAGE_KEY,
} from '../src/shared/settings';

describe('settings normalization', () => {
  it('trims both model slots and target language when loading stored settings', async () => {
    await chrome.storage.local.set({
      [SETTINGS_STORAGE_KEY]: {
        ...DEFAULT_SETTINGS,
        modelProfile: 'quality',
        qualityModelId: ' openai/gpt-5.6-terra ',
        economyModelId: ' openai/gpt-5.6-luna ',
        targetLanguage: ' ja ',
      },
    });

    const settings = await loadSettings();

    expect(settings.model).toBe('openai/gpt-5.6-terra');
    expect(settings.qualityModelId).toBe('openai/gpt-5.6-terra');
    expect(settings.economyModelId).toBe('openai/gpt-5.6-luna');
    expect(settings.targetLanguage).toBe('ja');
  });

  it('falls back to the profile default when a model slot is empty', () => {
    const settings = normalizeSettings({
      ...DEFAULT_SETTINGS,
      modelProfile: 'quality',
      qualityModelId: '   ',
    });

    expect(settings.model).toBe(DEFAULT_SETTINGS.qualityModelId);
  });

  it('preserves stored translateFullPage:false when default is true', async () => {
    await chrome.storage.local.set({
      [SETTINGS_STORAGE_KEY]: {
        ...DEFAULT_SETTINGS,
        translateFullPage: false,
      },
    });

    const settings = await loadSettings();
    expect(settings.translateFullPage).toBe(false);
  });

  it('migrates the old "fast" preset into the economy slot', () => {
    const settings = normalizeSettings({
      modelPreset: 'fast',
      model: 'legacy/fast-model',
    } as any);

    expect(settings.modelProfile).toBe('economy');
    expect(settings.economyModelId).toBe('legacy/fast-model');
    expect(settings.model).toBe('legacy/fast-model');
  });

  it('migrates the old "accurate" preset into the quality slot', () => {
    const settings = normalizeSettings({
      modelPreset: 'accurate',
      model: 'legacy/accurate-model',
    } as any);

    expect(settings.modelProfile).toBe('quality');
    expect(settings.qualityModelId).toBe('legacy/accurate-model');
    expect(settings.model).toBe('legacy/accurate-model');
  });

  it('preserves an old custom model in the quality slot', () => {
    const settings = normalizeSettings({ modelPreset: 'custom', customModelId: 'foo/bar' } as any);

    expect(settings.model).toBe('foo/bar');
    expect(settings.modelProfile).toBe('quality');
    expect(settings.qualityModelId).toBe('foo/bar');
  });

  it('falls back to Terra when an old custom model ID is empty', () => {
    const settings = normalizeSettings({ modelPreset: 'custom', customModelId: '' } as any);
    expect(settings.model).toBe('openai/gpt-5.6-terra');
  });

  it('resolves the active model from the selected profile', () => {
    const quality = normalizeSettings({
      ...DEFAULT_SETTINGS,
      modelProfile: 'quality',
      qualityModelId: 'provider/quality-model',
      economyModelId: 'provider/economy-model',
    });
    const economy = normalizeSettings({ ...quality, modelProfile: 'economy' });

    expect(quality.model).toBe('provider/quality-model');
    expect(economy.model).toBe('provider/economy-model');
  });

  it('persists normalized settings', async () => {
    await saveSettings({
      ...DEFAULT_SETTINGS,
      economyModelId: ' openai/gpt-5.6-luna ',
      targetLanguage: ' ja ',
    });

    expect(chrome.storage.local.set).toHaveBeenCalledWith({
      [SETTINGS_STORAGE_KEY]: expect.objectContaining({
        model: 'openai/gpt-5.6-luna',
        economyModelId: 'openai/gpt-5.6-luna',
        targetLanguage: 'ja',
      }),
    });
  });
});
