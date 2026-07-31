import { describe, expect, it } from 'vitest';
import { hasMixedLanguageContent, isLikelyUntranslated } from '../src/core/blocks';

describe('translation language quality gates', () => {
  it('allows model, organization, agent, and person names to remain in Latin script', () => {
    expect(isLikelyUntranslated('OpenBrain', 'OpenBrain', 'ja')).toBe(false);
    expect(isLikelyUntranslated('Agent-4', 'Agent-4', 'ja')).toBe(false);
    expect(isLikelyUntranslated('Daniel Kokotajlo', 'Daniel Kokotajlo', 'ja')).toBe(false);
  });

  it('still catches an untranslated title or sentence', () => {
    expect(
      isLikelyUntranslated(
        'Mid 2025: Stumbling Agents',
        'Mid 2025: Stumbling Agents',
        'ja',
        { minLetters: 4 },
      ),
    ).toBe(true);
    expect(
      isLikelyUntranslated(
        'The model remains capable of completing the task.',
        'The model remains capable of completing the task.',
        'ja',
      ),
    ).toBe(true);
  });

  it('does not mistake preserved proper names for untranslated prose', () => {
    const source =
      'OpenBrain and DeepCent compare Agent-4 with the National AI Safety Institute.';
    const translated =
      'OpenBrainとDeepCentは、Agent-4をNational AI Safety Instituteと比較する。';

    expect(hasMixedLanguageContent(translated, source, 'ja')).toBe(false);
  });

  it('allows a short source-language example when the surrounding explanation is translated', () => {
    const source =
      'Without neuralese, the model can predict all of the sentence “This is an example” at the same time.';
    const translated =
      'ニューラル語を使わなければ、モデルは「This is an example」という文のすべてを同時に予測できる。';

    expect(hasMixedLanguageContent(translated, source, 'ja')).toBe(false);
  });

  it('allows several organization names in an otherwise translated sentence', () => {
    const source =
      'And then there is Redwood Research and Anthropic’s alignment-faking experiment. For discussion of the differences between this setting and real life, see this comment thread by one of the main authors.';
    const translated =
      'さらに、Redwood ResearchとAnthropicによるアラインメント偽装実験もある。この設定と現実世界との違いについては、主要著者の一人によるコメントスレッドを参照されたい。';

    expect(hasMixedLanguageContent(translated, source, 'ja')).toBe(false);
  });

  it('catches a source-language clause left inside an otherwise translated paragraph', () => {
    const source =
      'The model remains capable of completing the task. Researchers continue the evaluation.';
    const translated =
      'そのモデルは能力を保っている。Researchers continue the evaluation.そのため検証が必要である。';

    expect(hasMixedLanguageContent(translated, source, 'ja')).toBe(true);
  });
});
