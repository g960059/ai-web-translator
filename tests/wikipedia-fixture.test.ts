import { TranslationController } from '../src/content/translation-controller';
import { createSettings, loadFixture, setDocumentHtml } from './test-utils';
import { getChromeMock } from './setup';

function translateWikipediaFragment(fragment: string): string {
  const phrases: string[] = [];
  if (/\blinear representation\b/i.test(fragment)) phrases.push('線形表現');
  if (/\bfollowing three maps\b|\bthree maps\b/i.test(fragment)) phrases.push('3 つの写像');
  if (/\bgroup homomorphism defined by\b/i.test(fragment)) phrases.push('次で定まる群準同型');
  if (/\bdiagram commutes\b|\bthe following diagram commutes\b/i.test(fragment)) phrases.push('図式は可換');
  if (/\bSuch a map is also called\b|\bequivariant map\b/i.test(fragment)) phrases.push('線形写像');
  if (/\brepresentation theory\b/i.test(fragment)) phrases.push('表現論');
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
  const focus = phrases.join('。') || '表現論';
  return `${focus}について、日本語で詳しく説明しています。群と表現の関係を保ちながら、本文全体を自然な日本語として訳しています。`;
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

describe('Wikipedia-derived mathematical fixture', () => {
  it('translates mathematical and diagram-heavy Wikipedia markup without breaking formulas', async () => {
    setDocumentHtml(loadFixture('wikipedia-representation-theory.html'));

    const chromeMock = getChromeMock();
    const settings = createSettings({ style: 'source-like' });
    const providerCalls: string[] = [];

    (chromeMock.runtime.sendMessage as any).mockImplementation(
      async (message: { type: string; request?: { fragments: string[] } }) => {
        if (message.type === 'SESSION_STATE_CHANGED') {
          return { ok: true };
        }

        if (message.type === 'TRANSLATE_API' && message.request) {
          providerCalls.push(...message.request.fragments);
          const translations = message.request.fragments.map(translateWikipediaFragment);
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

    const initialMathElements = document.querySelectorAll('.mwe-math-element').length;
    const initialFallbackImages = document.querySelectorAll('.mwe-math-fallback-image-inline').length;
    const controller = new TranslationController(document);

    const response = await controller.handleMessage({
      type: 'START_TRANSLATION',
      settings,
      scope: 'main',
    });

    expect(response.ok).toBe(true);
    await waitForFixtureTranslation(controller);
    expect(providerCalls.length).toBeGreaterThan(0);

    expect(document.querySelectorAll('.mwe-math-element')).toHaveLength(initialMathElements);
    expect(document.querySelectorAll('.mwe-math-fallback-image-inline')).toHaveLength(
      initialFallbackImages,
    );

    // End-to-end translation correctness: each prose element receives Japanese.
    expect(document.getElementById('linear-representation')?.textContent).toContain('線形表現');
    expect(document.getElementById('cases-lead')?.textContent).toContain('3 つの写像');
    expect(document.getElementById('matrix-lead')?.textContent).toContain('群準同型');
    expect(document.getElementById('diagram-paragraph')?.textContent).toContain('図式は可換');
    expect(document.getElementById('diagram-tail')?.textContent).toContain('線形写像');

    const diagramImage = document.querySelector(
      '#diagram-paragraph img.mw-file-element',
    ) as HTMLImageElement | null;
    expect(diagramImage?.src).toContain('Equivariant_map.svg');

    const casesImage = document.querySelector('#cases-block img') as HTMLImageElement | null;
    expect(casesImage?.alt).toContain('\\begin{cases}');

    const matrixImage = document.querySelector('#matrix-block img') as HTMLImageElement | null;
    expect(matrixImage?.alt).toContain('\\begin{pmatrix}');

    expect(
      document.querySelector('#linear-representation a[href="/wiki/General_linear_group"]'),
    ).toBeInTheDocument();
    expect(
      document.querySelector('#diagram-tail a[href="/wiki/Equivariant_map"]'),
    ).toBeInTheDocument();
  });
});
