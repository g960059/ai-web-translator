import { TranslationController } from '../src/content/translation-controller';
import { getChromeMock } from './setup';
import { createSettings, loadFixture, setDocumentHtml } from './test-utils';

function translateFiniteGroupsFragment(fragment: string): string {
  const phrases: string[] = [];
  if (/\boperations of groups on vector spaces\b/i.test(fragment)) {
    phrases.push('群のベクトル空間への作用');
  }
  if (/\bpermutation representations\b/i.test(fragment)) phrases.push('置換表現');
  if (/\bMaschke\b/i.test(fragment)) phrases.push('Maschke');
  if (/\blinear representation\b/i.test(fragment)) phrases.push('線形表現');
  if (/\bgroup homomorphism\b/i.test(fragment)) phrases.push('群準同型');
  if (/\bequivariant\b/i.test(fragment)) phrases.push('同変');
  if (/\bcharacter of the representation\b/i.test(fragment)) phrases.push('表現の指標');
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
  return `${focus}について、日本語で詳しく説明しています。群の作用と表現の意味を保ちながら、本文全体を自然な日本語として訳しています。`;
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

describe('Wikipedia-derived finite-groups mathematical fixture', () => {
  it('translates finite-groups math and diagram-heavy markup without breaking formulas or media', async () => {
    setDocumentHtml(loadFixture('wikipedia-representation-theory-of-finite-groups.html'));

    const chromeMock = getChromeMock();
    const settings = createSettings({ style: 'source-like' });
    const providerCalls: Array<{
      contentMode: string;
      fragments: string[];
      hasProtectedMarkers?: boolean;
      fragmentIds?: string[];
    }> = [];

    (chromeMock.runtime.sendMessage as any).mockImplementation(
      async (message: {
        type: string;
        request?: {
          contentMode: string;
          fragments: string[];
          hasProtectedMarkers?: boolean;
          fragmentIds?: string[];
        };
      }) => {
        if (message.type === 'SESSION_STATE_CHANGED') {
          return { ok: true };
        }

        if (message.type === 'TRANSLATE_API' && message.request) {
          providerCalls.push(message.request);
          const translations = message.request.fragments.map(translateFiniteGroupsFragment);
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
    const initialMediaImages = document.querySelectorAll('img.mw-file-element').length;
    const controller = new TranslationController(document);

    const response = await controller.handleMessage({
      type: 'START_TRANSLATION',
      settings,
      scope: 'main',
    });

    expect(response.ok).toBe(true);
    await waitForFixtureTranslation(controller);
    expect(providerCalls.some((request) => request.hasProtectedMarkers)).toBe(true);
    expect(providerCalls.some((request) => request.contentMode === 'text')).toBe(true);
    expect(providerCalls.some((request) => request.fragments.some((fragment) => fragment.includes('[[x')))).toBe(
      true,
    );

    expect(document.querySelectorAll('.mwe-math-element')).toHaveLength(initialMathElements);
    expect(document.querySelectorAll('.mwe-math-fallback-image-inline')).toHaveLength(
      initialFallbackImages,
    );
    expect(document.querySelectorAll('img.mw-file-element')).toHaveLength(initialMediaImages);

    // End-to-end translation correctness: each prose element receives Japanese.
    expect(document.getElementById('intro-paragraph')?.textContent).toContain('群のベクトル空間への作用');
    expect(document.getElementById('matrix-paragraph')?.textContent).toContain('群準同型');
    expect(document.getElementById('equivariant-tail')?.textContent).toContain('同変');
    expect(document.getElementById('character-paragraph')?.textContent).toContain('指標');

    const diagramImage = document.querySelector(
      '#equivariant-block img.mw-file-element',
    ) as HTMLImageElement | null;
    expect(diagramImage?.src).toContain('Equivariant_map.svg');

    expect(
      document.querySelector('#intro-paragraph a[href="/wiki/Permutation_representation"]'),
    ).toBeInTheDocument();
    expect(
      document.querySelector('#equivariant-tail a[href="/wiki/Equivariant_map"]'),
    ).toBeInTheDocument();

    const matrixImages = Array.from(
      document.querySelectorAll('#matrix-paragraph img.mwe-math-fallback-image-inline'),
    ) as HTMLImageElement[];
    expect(matrixImages.some((image) => image.alt.includes('\\begin{pmatrix}'))).toBe(true);
  });
});
