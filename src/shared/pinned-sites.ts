import { removeBlockedSite } from './blocked-sites';

export const PINNED_SITES_KEY = 'pinned-sites:v1';

export async function getPinnedSites(): Promise<string[]> {
  const result = await chrome.storage.local.get(PINNED_SITES_KEY);
  return (result[PINNED_SITES_KEY] as string[]) ?? [];
}

export async function addPinnedSite(hostname: string): Promise<void> {
  await removeBlockedSite(hostname);
  const sites = await getPinnedSites();
  if (!sites.includes(hostname)) {
    sites.push(hostname);
    await chrome.storage.local.set({ [PINNED_SITES_KEY]: sites });
  }
}

export async function removePinnedSite(hostname: string): Promise<void> {
  const sites = await getPinnedSites();
  const filtered = sites.filter((s) => s !== hostname);
  await chrome.storage.local.set({ [PINNED_SITES_KEY]: filtered });
}

export async function isPinnedSite(hostname: string): Promise<boolean> {
  const sites = await getPinnedSites();
  return sites.includes(hostname);
}
