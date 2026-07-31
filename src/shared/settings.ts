import type { ExtensionSettings, ModelProfile } from './types';

export const SETTINGS_STORAGE_KEY = 'settings_v2';
export const DEFAULT_QUALITY_MODEL_ID = 'openai/gpt-5.6-terra';
export const DEFAULT_ECONOMY_MODEL_ID = 'openai/gpt-5.6-luna';
export const DEFAULT_MODEL_ID = DEFAULT_ECONOMY_MODEL_ID;

export const MODEL_PROFILES: Record<
  ModelProfile,
  { label: string; description: string; defaultModelId: string }
> = {
  quality: {
    label: '高品質',
    description: '精度を優先',
    defaultModelId: DEFAULT_QUALITY_MODEL_ID,
  },
  economy: {
    label: '低価格',
    description: '料金を抑える',
    defaultModelId: DEFAULT_ECONOMY_MODEL_ID,
  },
};

const VALID_MODEL_PROFILES = new Set<ModelProfile>(['quality', 'economy']);

export const VERIFIED_MODELS = new Set([
  DEFAULT_QUALITY_MODEL_ID,
  DEFAULT_MODEL_ID,
  'google/gemini-3.1-flash-lite-preview',
  'google/gemini-3-flash-preview',
  'google/gemma-4-31b-it',
  'qwen/qwen3.5-35b-a3b',
]);

export const DEFAULT_SETTINGS: ExtensionSettings = {
  provider: 'openrouter',
  apiKey: '',
  model: DEFAULT_ECONOMY_MODEL_ID,
  modelProfile: 'economy',
  qualityModelId: DEFAULT_QUALITY_MODEL_ID,
  economyModelId: DEFAULT_ECONOMY_MODEL_ID,
  targetLanguage: resolveDefaultTargetLanguage(),
  style: 'auto',
  translateFullPage: true,
  cacheEnabled: true,
  showOriginalOnHover: true,
};

const VALID_STYLES = new Set<ExtensionSettings['style']>([
  'auto',
  'readable',
  'precise',
  'source-like',
]);

function resolveDefaultTargetLanguage(): string {
  if (typeof chrome !== 'undefined' && chrome.i18n?.getUILanguage) {
    return chrome.i18n.getUILanguage() || 'ja';
  }

  if (typeof navigator !== 'undefined' && navigator.language) {
    return navigator.language;
  }

  return 'ja';
}

export function normalizeSettings(
  settings: StoredSettings | ExtensionSettings | undefined,
): ExtensionSettings {
  const provider = settings?.provider === 'openrouter' ? 'openrouter' : DEFAULT_SETTINGS.provider;
  const apiKey = typeof settings?.apiKey === 'string' ? settings.apiKey.trim() : DEFAULT_SETTINGS.apiKey;

  const migratedModelSettings = migrateLegacyModelSettings(settings);
  const modelProfile =
    settings?.modelProfile && VALID_MODEL_PROFILES.has(settings.modelProfile)
      ? settings.modelProfile
      : migratedModelSettings.modelProfile;
  const qualityModelId = normalizeModelId(
    settings?.qualityModelId,
    migratedModelSettings.qualityModelId,
  );
  const economyModelId = normalizeModelId(
    settings?.economyModelId,
    migratedModelSettings.economyModelId,
  );
  const model = modelProfile === 'quality' ? qualityModelId : economyModelId;

  const targetLanguage =
    typeof settings?.targetLanguage === 'string' && settings.targetLanguage.trim().length > 0
      ? settings.targetLanguage.trim()
      : DEFAULT_SETTINGS.targetLanguage;
  const style =
    settings?.style && VALID_STYLES.has(settings.style) ? settings.style : DEFAULT_SETTINGS.style;

  return {
    provider,
    apiKey,
    model,
    modelProfile,
    qualityModelId,
    economyModelId,
    targetLanguage,
    style,
    translateFullPage:
      typeof settings?.translateFullPage === 'boolean'
        ? settings.translateFullPage
        : DEFAULT_SETTINGS.translateFullPage,
    cacheEnabled:
      typeof settings?.cacheEnabled === 'boolean'
        ? settings.cacheEnabled
        : DEFAULT_SETTINGS.cacheEnabled,
    showOriginalOnHover:
      typeof settings?.showOriginalOnHover === 'boolean'
        ? settings.showOriginalOnHover
        : DEFAULT_SETTINGS.showOriginalOnHover,
  };
}

type StoredSettings = Partial<ExtensionSettings> & {
  modelPreset?: string;
  customModelId?: string;
};

function normalizeModelId(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function migrateLegacyModelSettings(settings: StoredSettings | undefined): Pick<
  ExtensionSettings,
  'modelProfile' | 'qualityModelId' | 'economyModelId'
> {
  const legacyPreset = settings?.modelPreset;
  const legacyFallback = legacyPreset === 'premium'
    || legacyPreset === 'accurate'
    || legacyPreset === 'custom'
    ? DEFAULT_QUALITY_MODEL_ID
    : DEFAULT_ECONOMY_MODEL_ID;
  const legacyModel = normalizeModelId(
    legacyPreset === 'custom' ? settings?.customModelId : settings?.model,
    legacyFallback,
  );

  if (legacyPreset === 'premium' || legacyPreset === 'accurate' || legacyPreset === 'custom') {
    return {
      modelProfile: 'quality',
      qualityModelId: legacyModel,
      economyModelId: DEFAULT_ECONOMY_MODEL_ID,
    };
  }

  if (legacyPreset === 'lite') {
    return {
      modelProfile: 'economy',
      qualityModelId: DEFAULT_QUALITY_MODEL_ID,
      economyModelId: legacyModel,
    };
  }

  return {
    modelProfile: 'economy',
    qualityModelId: DEFAULT_QUALITY_MODEL_ID,
    economyModelId: legacyPreset === 'standard' || legacyPreset === 'fast'
      ? legacyModel
      : DEFAULT_ECONOMY_MODEL_ID,
  };
}

export async function loadSettings(): Promise<ExtensionSettings> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return normalizeSettings(DEFAULT_SETTINGS);
  }

  const result = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
  const stored = result[SETTINGS_STORAGE_KEY] as StoredSettings | undefined;
  return normalizeSettings(stored ?? DEFAULT_SETTINGS);
}

export async function saveSettings(settings: ExtensionSettings): Promise<void> {
  await chrome.storage.local.set({
    [SETTINGS_STORAGE_KEY]: normalizeSettings(settings),
  });
}
