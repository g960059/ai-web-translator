import {
  canonicalizeProtectedHtmlMarkers,
  recoverMissingProtectedMarkers,
  restorePlaceholderRichText,
  restorePreparedContent,
  restoreProtectedHtml,
} from '../core/html';
import type { TranslationContentMode } from '../shared/types';

export interface FragmentRestoreInput {
  translatedFragment: string;
  restoreContentMode: TranslationContentMode;
  restoreMap: Record<string, string>;
  targetLanguage: string;
  preparedContent: string;
  placeholderTagMap?: Record<string, string>;
  placeholderWrapperPrefix?: string;
  placeholderWrapperSuffix?: string;
  skipWrapperRestore?: boolean;
  protectedHtmlMap?: Record<string, string>;
}

export interface FragmentRestoreResult {
  restoredFragment: string;
  missingMarkers: string[];
}

export function restoreTranslationFragment(input: FragmentRestoreInput): FragmentRestoreResult {
  const preparedFragment = restorePreparedContent(
    input.translatedFragment,
    input.restoreContentMode,
    input.restoreMap,
  );
  const normalizedProtectedFragment =
    input.placeholderTagMap || input.protectedHtmlMap
      ? tightenProtectedMarkerSpacing(preparedFragment, input.targetLanguage)
      : preparedFragment;
  const canonicalProtectedFragment = input.protectedHtmlMap
    ? canonicalizeProtectedHtmlMarkers(
        normalizedProtectedFragment,
        input.protectedHtmlMap,
      )
    : normalizedProtectedFragment;
  let protectedSafeFragment = canonicalProtectedFragment;
  let missingMarkers: string[] = [];
  if (input.protectedHtmlMap) {
    const recovered = recoverMissingProtectedMarkers(
      canonicalProtectedFragment,
      input.protectedHtmlMap,
      input.preparedContent,
    );
    protectedSafeFragment = recovered.recovered;
    missingMarkers = recovered.missingMarkers;
  }
  const placeholderRestoredFragment = input.placeholderTagMap
    ? restorePlaceholderRichText(protectedSafeFragment, input.placeholderTagMap)
    : protectedSafeFragment;
  const wrappedPlaceholderFragment =
    !input.skipWrapperRestore &&
    input.placeholderWrapperPrefix &&
    input.placeholderWrapperSuffix
      ? `${input.placeholderWrapperPrefix}${placeholderRestoredFragment}${input.placeholderWrapperSuffix}`
      : placeholderRestoredFragment;
  const restoredFragment = input.protectedHtmlMap
    ? restoreProtectedHtml(wrappedPlaceholderFragment, input.protectedHtmlMap)
    : wrappedPlaceholderFragment;

  return {
    restoredFragment,
    missingMarkers,
  };
}

function tightenProtectedMarkerSpacing(content: string, targetLanguage: string): string {
  if (!/^(ja|zh|ko)\b/i.test(targetLanguage)) {
    return content;
  }

  // Remove spaces around markers for CJK, but preserve a space between
  // common Japanese particles and a marker when the marker is followed
  // by another particle. Without this, marker restoration can collapse
  // neighboring particles into invalid text.
  let result = content
    .replace(/\s*(\[\[(?:\/?t\d+|x\d+)\]\])\s*/gi, '$1')
    .replace(/\s+([。、！？])/g, '$1');
  // Re-insert space: particle + marker + particle -> particle + space + marker
  result = result.replace(
    /([はがをにもへや])(\[\[(?:x\d+)\]\])([のにでがをはもへ])/gi,
    '$1 $2$3',
  );
  return result;
}
