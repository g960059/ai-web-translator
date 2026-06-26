import { isBlockedSite } from '../shared/blocked-sites';
import { isPinnedSite, PINNED_SITES_KEY } from '../shared/pinned-sites';
import {
  getCachedPageLanguageVerdict,
  setCachedPageLanguageVerdict,
  type CachedPageLanguageVerdict,
  type PageLanguageVerdict,
} from '../shared/page-language-verdicts';
import { sampleMainText, isLikelyPageInTargetLanguage } from '../core/blocks';
import { localizeRuntimeError } from '../shared/error-messages';
import { formatLanguageLabel } from '../shared/languages';
import type { SessionWarningSummary, TranslationStatus, WidgetState } from '../shared/types';
import { WIDGET_SVGS } from './widget-svgs';

type BubbleActionKind = 'none' | 'start-page' | 'start-selection' | 'retry' | 'focus-warning';
type RestingActionKind = 'none' | 'resume-page' | 'review-warnings';

export class TranslationOverlay {
  private readonly host: HTMLDivElement;
  private readonly shadowRoot: ShadowRoot;
  private readonly container: HTMLDivElement;
  private readonly mascot: HTMLButtonElement;
  private readonly ringFill!: SVGCircleElement;
  private readonly bubble: HTMLDivElement;
  private readonly bubbleText: HTMLSpanElement;
  private readonly bubbleAction: HTMLButtonElement;

  /* ── Popover elements ── */
  private readonly popoverHost: HTMLDivElement;
  private readonly popoverShadowRoot: ShadowRoot;
  private readonly popoverBody: HTMLDivElement;
  private readonly popoverApplyBtn: HTMLButtonElement;
  private readonly popoverCloseBtn: HTMLButtonElement;
  private popoverDismissHandler: ((e: MouseEvent) => void) | null = null;

  private bubbleTimeoutId: number | null = null;
  private doneTransitionId: number | null = null;
  private currentState: WidgetState = 'off';
  private currentBubbleAction: BubbleActionKind = 'none';
  private restingAction: RestingActionKind = 'none';
  private currentErrorMessage = '';
  private selectionListenerAttached = false;
  private pageLanguageVerdict: PageLanguageVerdict = 'pending';
  private sitePinned = false;
  private detectGeneration = 0;
  private targetLanguage = chrome.i18n?.getUILanguage?.() ?? 'ja';

  onStartTranslation: (() => void) | null = null;
  onTranslateSelection: (() => void) | null = null;
  onQuickTranslateSelection: (() => void) | null = null;
  onApplySelectionInline: (() => void) | null = null;
  onRetry: (() => void) | null = null;
  onCancel: (() => void) | null = null;
  onFocusNextWarning: (() => void) | null = null;

  constructor(private readonly documentRef: Document) {
    this.host = documentRef.createElement('div');
    this.host.dataset.aiWebTranslatorWidget = 'true';
    this.host.style.position = 'fixed';
    this.host.style.right = '20px';
    this.host.style.bottom = '20px';
    this.host.style.zIndex = '2147483646';
    this.host.style.pointerEvents = 'none';
    documentRef.body.appendChild(this.host);

    this.shadowRoot = this.host.attachShadow({ mode: 'open' });

    const wrapper = documentRef.createElement('div');
    wrapper.innerHTML = `
      <style>
        :host {
          all: initial;
        }
        .widget-container {
          position: relative;
          display: flex;
          flex-direction: column;
          align-items: flex-end;
          gap: 8px;
          pointer-events: auto;
        }
        .bubble {
          position: absolute;
          bottom: 52px;
          right: 0;
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto;
          align-items: center;
          gap: 10px;
          box-sizing: border-box;
          width: 280px;
          max-width: calc(100vw - 88px);
          min-width: 188px;
          padding: 10px 14px;
          border-radius: 16px 16px 4px 16px;
          background: rgba(255, 251, 241, 0.97);
          border: 1px solid rgba(127, 88, 12, 0.14);
          box-shadow: 0 8px 24px rgba(121, 87, 23, 0.14);
          font-family: "Hiragino Sans", "Noto Sans JP", "Yu Gothic", sans-serif;
          font-size: 12.5px;
          line-height: 1.55;
          color: #4a3312;
          opacity: 0;
          transform: translateY(4px) scale(0.95);
          transition: opacity 200ms ease, transform 200ms ease;
          pointer-events: none;
          white-space: normal;
          text-wrap: pretty;
        }
        .bubble.visible {
          opacity: 1;
          transform: translateY(0) scale(1);
          pointer-events: auto;
        }
        .bubble[data-has-action="false"] {
          display: block;
          width: 260px;
          max-width: calc(100vw - 88px);
          min-width: 0;
        }
        .bubble-text {
          min-width: 0;
          overflow-wrap: break-word;
          word-break: normal;
        }
        .bubble-action {
          flex-shrink: 0;
          align-self: center;
          border: none;
          border-radius: 999px;
          padding: 5px 10px;
          background: linear-gradient(180deg, #f6c649, #e5aa22);
          color: #4a3312;
          font: inherit;
          font-size: 11.5px;
          font-weight: 700;
          cursor: pointer;
          white-space: nowrap;
          transition: transform 120ms ease, opacity 120ms ease;
        }
        .bubble-action:hover {
          transform: translateY(-1px);
        }
        .bubble-action:empty {
          display: none;
        }
        .mascot {
          width: 44px;
          height: 44px;
          padding: 0;
          border: none;
          background: transparent;
          cursor: pointer;
          border-radius: 12px;
          transition: transform 200ms ease, box-shadow 200ms ease;
          filter: drop-shadow(0 4px 12px rgba(121, 87, 23, 0.18));
        }
        .mascot:hover {
          transform: scale(1.08);
        }
        .mascot:active {
          transform: scale(0.96);
        }
        .mascot:focus-visible,
        .bubble-action:focus-visible {
          outline: 2px solid rgba(239, 184, 52, 0.72);
          outline-offset: 2px;
        }
        .mascot svg {
          display: block;
          width: 100%;
          height: 100%;
        }
        @keyframes widget-spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .mascot .spin-arc {
          transform-origin: 20px 20px;
          animation: widget-spin 1.2s linear infinite;
        }
        @keyframes widget-bounce {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-2px); }
        }
        .mascot-wrap:has(.mascot[data-state="working"]) {
          animation: widget-bounce 1s ease-in-out infinite;
        }
        @keyframes widget-pulse {
          0% { transform: scale(1); }
          50% { transform: scale(1.1); }
          100% { transform: scale(1); }
        }
        .mascot[data-state="done"] {
          animation: widget-pulse 0.5s ease-out;
        }

        /* ── Steam animation for resting tea cup ── */
        @keyframes widget-steam {
          0% { opacity: 0.5; transform: translateY(0); }
          100% { opacity: 0; transform: translateY(-4px); }
        }
        .mascot .steam1 {
          animation: widget-steam 2s ease-out infinite;
        }
        .mascot .steam2 {
          animation: widget-steam 2s ease-out 0.6s infinite;
        }
        .widget-container[data-hidden="true"] {
          opacity: 0;
          pointer-events: none;
          transition: opacity 300ms ease;
        }
        .widget-container[data-hidden="false"] {
          opacity: 1;
          transition: opacity 300ms ease;
        }
        .mascot-wrap {
          position: relative;
          width: 44px;
          height: 44px;
        }
        .progress-ring {
          position: absolute;
          top: -3px;
          left: -3px;
          width: 50px;
          height: 50px;
          pointer-events: none;
          transform: rotate(-90deg);
        }
        .ring-bg {
          fill: none;
          stroke: rgba(192, 139, 26, 0.15);
          stroke-width: 2.5;
        }
        .ring-fill {
          fill: none;
          stroke: #c08b1a;
          stroke-width: 2.5;
          stroke-linecap: round;
          stroke-dasharray: 138.23;
          stroke-dashoffset: 138.23;
          transition: stroke-dashoffset 300ms ease, opacity 200ms ease;
          filter: drop-shadow(0 0 3px rgba(246, 198, 73, 0.6));
          opacity: 0;
        }
      </style>
      <div class="widget-container" data-hidden="true" role="status" aria-live="polite">
        <div class="bubble">
          <span class="bubble-text"></span>
          <button class="bubble-action" type="button"></button>
        </div>
        <div class="mascot-wrap">
          <svg class="progress-ring" viewBox="0 0 50 50">
            <circle class="ring-bg" cx="25" cy="25" r="22" />
            <circle class="ring-fill" cx="25" cy="25" r="22" />
          </svg>
          <button class="mascot" type="button" data-state="off"></button>
        </div>
      </div>
    `;

    this.shadowRoot.appendChild(wrapper);

    this.container = wrapper.querySelector('.widget-container') as HTMLDivElement;
    this.mascot = wrapper.querySelector('.mascot') as HTMLButtonElement;
    this.ringFill = wrapper.querySelector('.ring-fill') as unknown as SVGCircleElement;
    this.bubble = wrapper.querySelector('.bubble') as HTMLDivElement;
    this.bubbleText = wrapper.querySelector('.bubble-text') as HTMLSpanElement;
    this.bubbleAction = wrapper.querySelector('.bubble-action') as HTMLButtonElement;

    this.mascot.innerHTML = WIDGET_SVGS.off;
    this.mascot.setAttribute('aria-label', getMascotAriaLabel('off', 'none'));
    this.bubble.dataset.hasAction = 'false';
    this.bubbleAction.hidden = true;
    this.mascot.addEventListener('click', () => this.handleMascotClick());
    this.bubbleAction.addEventListener('click', (event) => {
      event.stopPropagation();
      this.triggerBubbleAction();
    });
    this.loadCachedPageLanguageVerdict();
    this.loadPinnedState();
    this.attachPinnedStateListener();
    this.syncDebugState();

    /* ── Popover host (separate from widget, positioned absolutely) ── */
    this.popoverHost = documentRef.createElement('div');
    this.popoverHost.dataset.aiWebTranslatorPopover = 'true';
    this.popoverHost.style.position = 'absolute';
    this.popoverHost.style.zIndex = '2147483647';
    this.popoverHost.style.pointerEvents = 'none';
    this.popoverHost.style.display = 'none';
    documentRef.body.appendChild(this.popoverHost);

    this.popoverShadowRoot = this.popoverHost.attachShadow({ mode: 'open' });

    const popoverWrapper = documentRef.createElement('div');
    popoverWrapper.innerHTML = `
      <style>
        :host { all: initial; }
        .popover {
          pointer-events: auto;
          box-sizing: border-box;
          max-width: 400px;
          min-width: 180px;
          padding: 12px 16px;
          border-radius: 10px;
          background: #fff;
          border: 1px solid rgba(0,0,0,0.08);
          box-shadow: 0 6px 24px rgba(0,0,0,0.13);
          font-family: "Hiragino Sans","Noto Sans JP","Yu Gothic",sans-serif;
          font-size: 13.5px;
          line-height: 1.65;
          color: #222;
          white-space: pre-wrap;
          word-break: break-word;
        }
        .popover-body {
          margin: 0 0 8px 0;
        }
        .popover-actions {
          display: flex;
          align-items: center;
          gap: 8px;
          justify-content: flex-end;
        }
        .popover-btn {
          border: none;
          border-radius: 6px;
          padding: 4px 12px;
          font: inherit;
          font-size: 12px;
          cursor: pointer;
          transition: background 100ms ease;
        }
        .popover-btn-close {
          background: #f0f0f0;
          color: #555;
        }
        .popover-btn-close:hover { background: #e4e4e4; }
        .popover-btn-apply {
          background: linear-gradient(180deg, #f6c649, #e5aa22);
          color: #4a3312;
          font-weight: 700;
        }
        .popover-btn-apply:hover { filter: brightness(1.05); }
        .popover-loading {
          color: #999;
          font-style: italic;
        }
      </style>
      <div class="popover">
        <div class="popover-body"></div>
        <div class="popover-actions">
          <button class="popover-btn popover-btn-close" type="button">閉じる</button>
          <button class="popover-btn popover-btn-apply" type="button">ページに反映</button>
        </div>
      </div>
    `;

    this.popoverShadowRoot.appendChild(popoverWrapper);
    this.popoverBody = popoverWrapper.querySelector('.popover-body') as HTMLDivElement;
    this.popoverCloseBtn = popoverWrapper.querySelector('.popover-btn-close') as HTMLButtonElement;
    this.popoverApplyBtn = popoverWrapper.querySelector('.popover-btn-apply') as HTMLButtonElement;

    this.popoverCloseBtn.addEventListener('click', () => this.hideTranslationPopover());
    this.popoverApplyBtn.addEventListener('click', () => {
      this.hideTranslationPopover();
      this.onApplySelectionInline?.();
    });
  }

  show(status: TranslationStatus, message: string, progressPercent: number): void {
    this.setVisible(true);
    this.applyTranslationStatus(status, message, progressPercent);
  }

  update(status: TranslationStatus, message: string, progressPercent: number): void {
    this.applyTranslationStatus(status, message, progressPercent);
  }

  complete(message: string): void {
    this.setDone(message);
  }

  fail(message: string, retryable = true): void {
    this.setError(message, retryable);
  }

  hide(): void {
    this.clearBubbleTimeout();
    this.clearDoneTransition();
    this.hideBubble();
    this.restingAction = 'none';
    this.setState('off');
    this.currentErrorMessage = '';
    this.pageLanguageVerdict = 'pending';
    ++this.detectGeneration;
    this.setVisible(false);
  }

  setVisible(visible: boolean): void {
    this.container.dataset.hidden = visible ? 'false' : 'true';
    this.host.dataset.visible = visible ? 'true' : 'false';
  }

  setTargetLanguage(targetLanguage: string): void {
    this.targetLanguage = targetLanguage.trim() || (chrome.i18n?.getUILanguage?.() ?? 'ja');
    this.pageLanguageVerdict = 'pending';
    ++this.detectGeneration;
    this.hideIfIdleAndUnpinned();
  }

  showIdleIcon(): void {
    this.clearDoneTransition();
    this.hideBubble();
    this.hideProgressRing();
    this.restingAction = 'none';
    this.setVisible(this.canPersistAmbientIdleIcon());
    this.setState('off');
    this.currentErrorMessage = '';
  }

  setWorking(options?: { completed?: number; total?: number; message?: string }): void {
    this.clearDoneTransition();
    this.restingAction = 'none';
    this.setVisible(true);
    this.setState('working');
    this.currentErrorMessage = '';
    if (options?.message) {
      this.showBubble(options.message, '', 1500, 'none');
    } else if (options?.total && options.total > 0 && options.completed !== undefined) {
      const pct = Math.round((options.completed / options.total) * 100);
      const text = `翻訳中 ${options.completed}/${options.total}（${pct}%）`;
      this.showBubble(text, '', 0, 'none');
      this.updateProgressRing(options.completed, options.total);
    } else {
      this.hideBubble();
    }
  }

  setRetrying(message = 'もう一度試しています…'): void {
    this.clearDoneTransition();
    this.restingAction = 'none';
    this.setVisible(true);
    this.setState('retrying');
    this.currentErrorMessage = '';
    this.showBubble(message, '', 0, 'none');
  }

  setResting(message = '', autoHideMs = 0, options?: { resumeAvailable?: boolean }): void {
    this.clearDoneTransition();
    this.setVisible(this.canPersistAmbientIdleIcon() || Boolean(message));
    this.restingAction = options?.resumeAvailable ? 'resume-page' : 'none';
    this.setState('resting');
    this.currentErrorMessage = '';
    if (message) {
      const effectiveAutoHideMs = this.sitePinned ? autoHideMs : autoHideMs || 2400;
      this.showBubble(
        message,
        this.restingAction === 'resume-page' ? '再開' : '',
        effectiveAutoHideMs,
        this.restingAction === 'resume-page' ? 'start-page' : 'none',
      );
      return;
    }
    this.hideBubble();
    this.hideIfIdleAndUnpinned();
  }

  setWarningResting(
    message = '一部そのまま残っています。',
    options?: { warningAvailable?: boolean },
  ): void {
    this.clearDoneTransition();
    this.setVisible(true);
    this.restingAction = options?.warningAvailable ? 'review-warnings' : 'none';
    this.setState('resting');
    this.currentErrorMessage = '';
    // Pinned sites keep the warning up. On neutral sites it auto-hides, but an
    // actionable warning ("次へ") gets a longer window so it can be read and acted
    // on before fading; a purely informational warning fades sooner.
    const warningAutoHideMs = this.sitePinned
      ? 0
      : this.restingAction === 'review-warnings'
        ? 12000
        : 6000;
    this.showBubble(
      message,
      this.restingAction === 'review-warnings' ? '次へ' : '',
      warningAutoHideMs,
      this.restingAction === 'review-warnings' ? 'focus-warning' : 'none',
    );
  }

  setDone(message = ''): void {
    this.clearDoneTransition();
    this.hideProgressRing();
    this.restingAction = 'none';
    this.setVisible(true);
    this.setState('done');
    this.currentErrorMessage = '';
    if (message) {
      this.showBubble(message, '', 2200, 'none');
    } else {
      this.hideBubble();
    }
    this.doneTransitionId = window.setTimeout(() => {
      this.doneTransitionId = null;
      this.setResting();
    }, 2200);
  }

  setError(message: string, retryable = true): void {
    this.clearDoneTransition();
    this.restingAction = 'none';
    this.setVisible(true);
    this.setState('error');
    this.currentErrorMessage = localizeRuntimeError(message);
    this.showBubble(
      this.currentErrorMessage,
      retryable ? '再試行' : '',
      0,
      retryable ? 'retry' : 'none',
    );
  }

  showNotice(message: string, autoHideMs = 0): void {
    this.setVisible(true);
    this.showBubble(message, '', autoHideMs, 'none');
  }

  clearNotice(): void {
    if (this.currentBubbleAction === 'none') {
      this.hideBubble();
    }
  }

  showPromptBubble(targetLanguage: string, autoHideMs = 3000): void {
    if (!this.canShowAmbientUi()) return;
    this.clearDoneTransition();
    this.restingAction = 'none';
    this.setVisible(true);
    this.setState('off');
    this.showBubble(buildPromptCopy(targetLanguage), '読む', autoHideMs, 'start-page');
  }

  showSelectionBubble(): void {
    if (!this.canShowAmbientUi()) return;
    this.clearDoneTransition();
    this.setVisible(true);
    this.showBubble(buildSelectionCopy(this.targetLanguage), '翻訳', 8000, 'start-selection');
  }

  detectAndPrompt(targetLanguage: string): void {
    this.setTargetLanguage(targetLanguage);
    const generation = ++this.detectGeneration;
    this.loadCachedPageLanguageVerdict();

    void isBlockedSite(window.location.hostname).then((blocked) => {
      if (generation !== this.detectGeneration) return;
      if (blocked) return;

      const targetPrimary = getPrimaryLanguage(targetLanguage);
      const userPrimary = getPrimaryLanguage(navigator.language || chrome.i18n?.getUILanguage?.() || '');
      const sample = sampleMainText(this.documentRef);
      const hintedPrimary = this.resolveHintedPagePrimaryLanguage();
      if (isSamePrimaryLanguage(hintedPrimary, targetPrimary, userPrimary)) {
        this.setPageLanguageVerdict('same');
        return;
      }

      // Tier 3: Content-based script analysis (with ja/zh disambiguation)
      if (
        isLikelyPageInTargetLanguage(sample, targetLanguage) ||
        (userPrimary !== '' && isLikelyPageInTargetLanguage(sample, userPrimary))
      ) {
        this.setPageLanguageVerdict('same');
        return;
      }

      const hasForeignLanguageHint =
        hintedPrimary !== '' &&
        hintedPrimary !== targetPrimary &&
        hintedPrimary !== userPrimary;

      // Substantial content gate
      const hasSubstantialContent =
        this.documentRef.querySelector('article, main, [role="main"]') !== null
        || sample.length > 500;
      if (!hasForeignLanguageHint && !hasSubstantialContent) return;

      this.setPageLanguageVerdict('foreign');
      this.showPromptBubble(targetLanguage, 4000);
    }).catch(() => {});
  }

  private resolveHintedPagePrimaryLanguage(): string {
    const lang = getPrimaryLanguage(this.documentRef.documentElement.lang ?? '');
    if (lang) return lang;

    return getPrimaryLanguage(this.resolveMetaLanguage());
  }

  private resolveMetaLanguage(): string {
    const httpEquiv = this.documentRef
      .querySelector('meta[http-equiv="content-language" i]')
      ?.getAttribute('content');
    if (httpEquiv) return httpEquiv.trim().toLowerCase();

    const ogLocale = this.documentRef
      .querySelector('meta[property="og:locale"]')
      ?.getAttribute('content');
    if (ogLocale) return ogLocale.trim().toLowerCase().replace('_', '-');

    return '';
  }

  attachSelectionListener(): void {
    if (this.selectionListenerAttached) {
      return;
    }
    this.selectionListenerAttached = true;

    let debounceId: number | null = null;
    this.documentRef.addEventListener('selectionchange', () => {
      if (debounceId !== null) {
        window.clearTimeout(debounceId);
      }
      debounceId = window.setTimeout(() => {
        debounceId = null;
        this.handleSelectionChange();
      }, 250);
    });
  }

  showTranslationPopover(text: string, anchorRect: DOMRect): void {
    this.popoverBody.textContent = text;
    this.popoverBody.classList.remove('popover-loading');
    this.popoverApplyBtn.style.display = '';

    this.positionPopover(anchorRect);
    this.popoverHost.style.display = '';
    this.popoverHost.style.pointerEvents = 'auto';

    this.attachPopoverDismissListener();
  }

  showTranslationPopoverLoading(anchorRect: DOMRect): void {
    this.popoverBody.textContent = '翻訳中…';
    this.popoverBody.classList.add('popover-loading');
    this.popoverApplyBtn.style.display = 'none';

    this.positionPopover(anchorRect);
    this.popoverHost.style.display = '';
    this.popoverHost.style.pointerEvents = 'auto';

    this.attachPopoverDismissListener();
  }

  hideTranslationPopover(): void {
    this.popoverHost.style.display = 'none';
    this.popoverHost.style.pointerEvents = 'none';
    this.detachPopoverDismissListener();
  }

  getSelectionRect(): DOMRect | null {
    const selection = this.documentRef.getSelection();
    if (!selection || selection.rangeCount === 0) {
      return null;
    }
    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      return null;
    }
    return rect;
  }

  private positionPopover(anchorRect: DOMRect): void {
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    const gap = 6;

    let top = anchorRect.bottom + scrollY + gap;
    let left = anchorRect.left + scrollX;

    // Clamp left so popover stays within viewport
    const maxLeft = scrollX + window.innerWidth - 420;
    if (left > maxLeft) {
      left = Math.max(scrollX, maxLeft);
    }

    this.popoverHost.style.top = `${top}px`;
    this.popoverHost.style.left = `${left}px`;
  }

  private attachPopoverDismissListener(): void {
    this.detachPopoverDismissListener();
    this.popoverDismissHandler = (e: MouseEvent) => {
      const path = e.composedPath();
      if (path.includes(this.popoverHost)) {
        return;
      }
      this.hideTranslationPopover();
    };
    // Delay attachment so the click that opened the popover doesn't immediately close it
    window.setTimeout(() => {
      if (this.popoverDismissHandler) {
        this.documentRef.addEventListener('click', this.popoverDismissHandler, true);
      }
    }, 0);
  }

  private detachPopoverDismissListener(): void {
    if (this.popoverDismissHandler) {
      this.documentRef.removeEventListener('click', this.popoverDismissHandler, true);
      this.popoverDismissHandler = null;
    }
  }

  private applyTranslationStatus(
    status: TranslationStatus,
    message: string,
    _progressPercent: number,
  ): void {
    switch (status) {
      case 'scanning':
      case 'queued':
      case 'translating':
        this.setWorking();
        return;
      case 'retrying':
        this.setRetrying(message || 'もう一度試しています…');
        return;
      case 'lazy':
        this.setResting();
        return;
      case 'completed':
        this.setDone(message);
        return;
      case 'completed_with_warnings':
        this.setWarningResting(message || buildWarningSummaryMessage(null), {
          warningAvailable: true,
        });
        return;
      case 'failed':
        this.setError(message);
        return;
      case 'cancelled':
      case 'idle':
      default:
        this.showIdleIcon();
    }
  }

  private setState(state: WidgetState): void {
    if (state === this.currentState) {
      this.updateMascotAriaLabel();
      this.syncDebugState();
      return;
    }
    this.currentState = state;
    this.mascot.dataset.state = state;
    this.mascot.innerHTML = WIDGET_SVGS[state];
    this.updateMascotAriaLabel();
    this.syncDebugState();
  }

  private updateProgressRing(completed: number, total: number): void {
    const circumference = 2 * Math.PI * 22;
    const progress = total > 0 ? completed / total : 0;
    const offset = circumference * (1 - progress);
    this.ringFill.style.strokeDashoffset = `${offset}`;
    this.ringFill.style.opacity = progress > 0 ? '1' : '0';
  }

  private hideProgressRing(): void {
    const circumference = 2 * Math.PI * 22;
    this.ringFill.style.strokeDashoffset = `${circumference}`;
    this.ringFill.style.opacity = '0';
  }

  private showBubble(
    text: string,
    actionLabel: string,
    autoHideMs: number,
    action: BubbleActionKind,
  ): void {
    this.clearBubbleTimeout();
    this.currentBubbleAction = action;
    this.bubble.dataset.hasAction = actionLabel ? 'true' : 'false';
    this.bubbleText.textContent = text;
    this.bubbleAction.textContent = actionLabel;
    this.bubbleAction.hidden = actionLabel.length === 0;
    this.bubble.classList.add('visible');
    this.syncDebugState();

    if (autoHideMs > 0) {
      this.bubbleTimeoutId = window.setTimeout(() => {
        this.hideBubble();
        this.hideIfIdleAndUnpinned();
      }, autoHideMs);
    }
  }

  private hideBubble(): void {
    this.clearBubbleTimeout();
    this.currentBubbleAction = 'none';
    this.bubble.dataset.hasAction = 'false';
    this.bubble.classList.remove('visible');
    this.bubbleText.textContent = '';
    this.bubbleAction.textContent = '';
    this.bubbleAction.hidden = true;
    this.syncDebugState();
  }

  private triggerBubbleAction(): void {
    const action = this.currentBubbleAction;
    this.hideBubble();

    switch (action) {
      case 'start-page':
        this.onStartTranslation?.();
        break;
      case 'start-selection':
        this.onQuickTranslateSelection?.();
        break;
      case 'retry':
        this.onRetry?.();
        break;
      case 'focus-warning':
        this.onFocusNextWarning?.();
        break;
      case 'none':
      default:
        break;
    }
  }

  private handleMascotClick(): void {
    if (this.currentBubbleAction !== 'none' && this.bubble.classList.contains('visible')) {
      this.triggerBubbleAction();
      return;
    }

    switch (this.currentState) {
      case 'off':
        this.showPromptBubble(this.targetLanguage, 0);
        break;
      case 'error':
        this.showBubble(this.currentErrorMessage || 'もう一度試しますか？', '再試行', 0, 'retry');
        break;
      case 'working':
        this.onCancel?.();
        break;
      case 'retrying':
        this.onCancel?.();
        break;
      case 'resting':
        if (this.restingAction === 'resume-page') {
          this.onStartTranslation?.();
          break;
        }
        if (this.restingAction === 'review-warnings') {
          this.onFocusNextWarning?.();
          break;
        }
        this.showBubble('続きを読み進めると、自動で訳していきます。', '', 1600, 'none');
        break;
      case 'done':
        this.showBubble('いま見えているところは訳し終えました。', '', 1600, 'none');
        break;
    }
  }

  private handleSelectionChange(): void {
    if (!this.canShowAmbientUi()) return;
    if (this.currentState === 'working' || this.currentState === 'retrying') {
      return;
    }

    const selection = this.documentRef.getSelection();
    const text = selection?.toString().trim() ?? '';

    if (text.length > 10) {
      this.showSelectionBubble();
      return;
    }

    if (this.currentBubbleAction === 'start-selection') {
      this.hideBubble();
    }
  }

  private clearBubbleTimeout(): void {
    if (this.bubbleTimeoutId !== null) {
      window.clearTimeout(this.bubbleTimeoutId);
      this.bubbleTimeoutId = null;
    }
  }

  private clearDoneTransition(): void {
    if (this.doneTransitionId !== null) {
      window.clearTimeout(this.doneTransitionId);
      this.doneTransitionId = null;
    }
  }

  private syncDebugState(): void {
    this.host.dataset.widgetState = this.currentState;
    this.host.dataset.bubbleAction = this.currentBubbleAction;
    this.host.dataset.bubbleVisible = this.bubble.classList.contains('visible') ? 'true' : 'false';
    this.host.dataset.restingAction = this.restingAction;
    this.host.dataset.pageLanguageVerdict = this.pageLanguageVerdict;
    this.host.dataset.sitePinned = this.sitePinned ? 'true' : 'false';
  }

  private updateMascotAriaLabel(): void {
    this.mascot.setAttribute('aria-label', getMascotAriaLabel(this.currentState, this.restingAction));
  }

  private canShowAmbientUi(): boolean {
    return this.pageLanguageVerdict === 'foreign';
  }

  private canPersistAmbientIdleIcon(): boolean {
    return this.sitePinned && this.pageLanguageVerdict === 'foreign';
  }

  private setPageLanguageVerdict(verdict: CachedPageLanguageVerdict): void {
    this.pageLanguageVerdict = verdict;
    this.syncDebugState();
    void setCachedPageLanguageVerdict(window.location.hostname, verdict).catch(() => undefined);
    if (verdict === 'same') {
      this.hideIfIdleAndUnpinned(true);
      return;
    }
    if (this.canPersistAmbientIdleIcon() && this.currentState === 'off') {
      this.setVisible(true);
    }
  }

  private loadCachedPageLanguageVerdict(): void {
    const generation = this.detectGeneration;
    void getCachedPageLanguageVerdict(window.location.hostname)
      .then((verdict) => {
        if (!verdict || generation !== this.detectGeneration) return;
        this.pageLanguageVerdict = verdict;
        this.syncDebugState();
        if (verdict === 'same') {
          this.hideIfIdleAndUnpinned(true);
          return;
        }
        if (this.canPersistAmbientIdleIcon() && this.currentState === 'off') {
          this.setVisible(true);
        }
      })
      .catch(() => undefined);
  }

  private loadPinnedState(): void {
    void isPinnedSite(window.location.hostname)
      .then((pinned) => this.setSitePinned(pinned))
      .catch(() => undefined);
  }

  private attachPinnedStateListener(): void {
    chrome.storage?.onChanged?.addListener?.((changes, areaName) => {
      if (areaName !== 'local' || !changes[PINNED_SITES_KEY]) return;
      const sites = (changes[PINNED_SITES_KEY].newValue as string[] | undefined) ?? [];
      this.setSitePinned(sites.includes(window.location.hostname));
    });
  }

  private setSitePinned(pinned: boolean): void {
    this.sitePinned = pinned;
    this.syncDebugState();
    if (this.canPersistAmbientIdleIcon() && isIdleLikeState(this.currentState)) {
      this.setVisible(true);
      return;
    }
    this.hideIfIdleAndUnpinned();
  }

  private hideIfIdleAndUnpinned(force = false): void {
    if (!force && this.canPersistAmbientIdleIcon()) return;
    if (!isIdleLikeState(this.currentState)) return;
    if (!force && this.bubble.classList.contains('visible')) return;
    this.setVisible(false);
  }
}

function getPrimaryLanguage(language: string): string {
  return language.trim().toLowerCase().replace('_', '-').split('-')[0] ?? '';
}

function isSamePrimaryLanguage(
  pagePrimary: string,
  targetPrimary: string,
  userPrimary: string,
): boolean {
  return pagePrimary !== '' && (pagePrimary === targetPrimary || pagePrimary === userPrimary);
}

function isIdleLikeState(state: WidgetState): boolean {
  return state === 'off' || state === 'resting' || state === 'done';
}

function buildPromptCopy(targetLanguage: string): string {
  const label = formatLanguageLabel(targetLanguage);
  if (label === '未設定') {
    return '翻訳しますか？';
  }

  return `${label}で読みますか？`;
}

function buildSelectionCopy(targetLanguage: string): string {
  const label = formatLanguageLabel(targetLanguage);
  if (label === '未設定') {
    return 'この部分を翻訳しますか？';
  }

  return `この部分を${label}で読みますか？`;
}

function getMascotAriaLabel(state: WidgetState, restingAction: RestingActionKind): string {
  switch (state) {
    case 'working':
      return '翻訳中です。押すと停止します。';
    case 'retrying':
      return '再試行中です。押すと停止します。';
    case 'resting':
      return restingAction === 'resume-page'
        ? '翻訳は停止中です。押すと続きを再開できます。'
        : restingAction === 'review-warnings'
          ? '一部そのまま残っています。押すと未解決の箇所へ移動します。'
        : '翻訳は待機中です。';
    case 'error':
      return '翻訳に失敗しました。押すと再試行できます。';
    case 'done':
      return 'いま見えているところは翻訳済みです。';
    case 'off':
    default:
      return '翻訳ウィジェットです。押すと読み始める案内を開きます。';
  }
}

function buildWarningSummaryMessage(summary: SessionWarningSummary | null): string {
  const count = summary?.totalBlocks ?? 0;
  if (count <= 0) {
    return '一部そのまま残っています。';
  }

  return `${count}箇所はそのまま残っています。`;
}
