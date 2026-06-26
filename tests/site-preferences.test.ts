import { describe, expect, it } from 'vitest';
import { addBlockedSite, isBlockedSite } from '../src/shared/blocked-sites';
import { addPinnedSite, isPinnedSite } from '../src/shared/pinned-sites';

describe('site preference exclusivity', () => {
  it('pinning a site removes it from the blocked list', async () => {
    await addBlockedSite('example.com');
    await addPinnedSite('example.com');

    expect(await isPinnedSite('example.com')).toBe(true);
    expect(await isBlockedSite('example.com')).toBe(false);
  });

  it('blocking a site removes it from the pinned list', async () => {
    await addPinnedSite('example.com');
    await addBlockedSite('example.com');

    expect(await isBlockedSite('example.com')).toBe(true);
    expect(await isPinnedSite('example.com')).toBe(false);
  });
});
