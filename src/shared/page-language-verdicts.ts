export type PageLanguageVerdict = 'pending' | 'same' | 'foreign';
export type CachedPageLanguageVerdict = Exclude<PageLanguageVerdict, 'pending'>;

export const PAGE_LANGUAGE_VERDICTS_KEY = 'page-language-verdicts:v1';

const MAX_PAGE_LANGUAGE_VERDICTS = 200;

interface PageLanguageVerdictEntry {
  verdict: CachedPageLanguageVerdict;
  updatedAt: number;
}

type PageLanguageVerdictStore = Record<string, PageLanguageVerdictEntry>;

export async function getCachedPageLanguageVerdict(
  hostname: string,
): Promise<CachedPageLanguageVerdict | null> {
  const store = await getPageLanguageVerdictStore();
  return store[hostname]?.verdict ?? null;
}

export async function setCachedPageLanguageVerdict(
  hostname: string,
  verdict: CachedPageLanguageVerdict,
): Promise<void> {
  const store = await getPageLanguageVerdictStore();
  store[hostname] = {
    verdict,
    updatedAt: Date.now(),
  };

  const boundedEntries = Object.entries(store)
    .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_PAGE_LANGUAGE_VERDICTS);

  await chrome.storage.local.set({
    [PAGE_LANGUAGE_VERDICTS_KEY]: Object.fromEntries(boundedEntries),
  });
}

async function getPageLanguageVerdictStore(): Promise<PageLanguageVerdictStore> {
  const result = await chrome.storage.local.get(PAGE_LANGUAGE_VERDICTS_KEY);
  const raw = result[PAGE_LANGUAGE_VERDICTS_KEY];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }

  return Object.entries(raw as Record<string, unknown>).reduce<PageLanguageVerdictStore>(
    (store, [hostname, value]) => {
      if (!hostname || !value || typeof value !== 'object') {
        return store;
      }
      const candidate = value as Partial<PageLanguageVerdictEntry>;
      if (
        (candidate.verdict === 'same' || candidate.verdict === 'foreign') &&
        typeof candidate.updatedAt === 'number'
      ) {
        store[hostname] = {
          verdict: candidate.verdict,
          updatedAt: candidate.updatedAt,
        };
      }
      return store;
    },
    {},
  );
}
