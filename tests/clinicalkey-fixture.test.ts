import { TranslationController } from '../src/content/translation-controller';
import { createSettings, loadFixture, setDocumentHtml } from './test-utils';
import { getChromeMock } from './setup';

function translateClinicalKeyFragment(fragment: string): string {
  const phrases: string[] = [];
  if (/\bmodel of cardiac contraction\b/i.test(fragment)) phrases.push('心収縮モデル');
  if (/\bhuman cardiomyocytes\b/i.test(fragment)) phrases.push('ヒト心筋細胞');
  if (/\bExperimental data\b/i.test(fragment)) phrases.push('実験データ');
  if (/\btroponin C units\b|\bcalcium bound\b/i.test(fragment)) phrases.push('トロポニン C');
  if (/\bnumerical stability\b|\bunblocked myosin binding sites\b/i.test(fragment)) {
    phrases.push('数値安定性');
  }
  return replaceSourceTextPreservingMarkup(fragment, buildJapaneseFixtureText(phrases));
}

function replaceSourceTextPreservingMarkup(content: string, replacement: string): string {
  return content
    .split(/(\[\[\s*\/?\s*t\d+\s*\]\]|\[\[\s*x\d+\s*\]\]|<[^>]+>)/gi)
    .map((part) => {
      if (!part || /^\[\[|^</.test(part)) {
        return part;
      }
      return /[A-Za-z]{2}/.test(part) ? replacement : part;
    })
    .join('');
}

function buildJapaneseFixtureText(phrases: string[]): string {
  const focus = phrases.join('。') || '医学論文';
  return `${focus}について、日本語で詳しく説明しています。原文の構造と保護された数式を保ちながら、本文全体を自然な日本語として訳しています。`;
}

function extractFixtureMarkers(content: string): string[] {
  return content.match(/\[\[[^\]]+\]\]/g) ?? [];
}

async function waitForFixtureTranslation(controller: TranslationController): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const snapshotResponse = (await controller.handleMessage({
      type: 'GET_SESSION_SNAPSHOT',
    })) as { snapshot?: { status?: string } };
    const status = snapshotResponse.snapshot?.status;

    if (status === 'lazy') {
      window.dispatchEvent(new Event('scroll'));
    }

    if (
      status !== 'scanning' &&
      status !== 'queued' &&
      status !== 'translating' &&
      status !== 'lazy'
    ) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  throw new Error('Timed out waiting for fixture translation to finish.');
}

describe('ClinicalKey article fixture', () => {
  it('translates the primary article title outside main without translating site chrome', async () => {
    setDocumentHtml(loadFixture('clinicalkey-cardiac-contraction.html'));

    const chromeMock = getChromeMock();
    const settings = createSettings({ style: 'source-like' });
    const providerCalls: string[] = [];
    const initialCatrpnMathElements = document.querySelectorAll('#catrpn-equation math').length;
    const initialBlockedMathElements = document.querySelectorAll('#blocked-equation math').length;

    (chromeMock.runtime.sendMessage as any).mockImplementation(
      async (message: { type: string; request?: { fragments: string[] } }) => {
        if (message.type === 'SESSION_STATE_CHANGED') {
          return { ok: true };
        }

        if (message.type === 'TRANSLATE_API' && message.request) {
          providerCalls.push(...message.request.fragments);
          const translations = message.request.fragments.map(translateClinicalKeyFragment);
          expect(translations).toHaveLength(message.request.fragments.length);
          message.request.fragments.forEach((fragment, index) => {
            expect(extractFixtureMarkers(translations[index])).toEqual(
              extractFixtureMarkers(fragment),
            );
          });
          return {
            ok: true,
            result: {
              translations,
            },
          };
        }

        return { ok: true };
      },
    );

    const controller = new TranslationController(document);
    const response = await controller.handleMessage({
      type: 'START_TRANSLATION',
      settings,
      scope: 'main',
    });

    expect(response.ok).toBe(true);
    await waitForFixtureTranslation(controller);
    expect(providerCalls.length).toBeGreaterThan(0);

    expect(document.getElementById('article-title')?.textContent).toContain('心収縮モデル');
    expect(document.getElementById('abstract-lead')?.textContent).toContain('実験データ');
    expect(document.getElementById('troponin-prose')?.textContent).toContain('トロポニン C');
    expect(document.getElementById('numerical-stability-prose')?.textContent).toContain('数値安定性');
    expect(document.getElementById('site-nav-label')?.textContent).toContain(
      'Browse all specialties and journals on the platform.',
    );
    expect(document.querySelectorAll('#catrpn-equation math')).toHaveLength(initialCatrpnMathElements);
    expect(document.querySelectorAll('#blocked-equation math')).toHaveLength(initialBlockedMathElements);
  });
});
