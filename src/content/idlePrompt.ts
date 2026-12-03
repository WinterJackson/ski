/**
 * Auto-dismiss handler for YouTube's idle confirmation dialog
 * ("Video paused. Continue watching?").
 *
 * Opt-in feature designed for long playlists, podcasts, music, and TV playback.
 * Strictly matches non-destructive idle continue-watching prompts so unrelated
 * dialogs (delete, clear history, sign out, etc.) are never clicked.
 */

import { isVisible, isClickable, getPlayerElement } from './detector';

const DIALOG_SELECTOR = 'yt-confirm-dialog-renderer, ytm-confirm-dialog-renderer, tp-yt-paper-dialog';
const CONFIRM_BUTTON_SELECTORS: readonly string[] = [
  '#confirm-button button',
  '#confirm-button [role="button"]',
  '#confirm-button',
  'yt-button-renderer#confirm-button button',
  '.dialog-buttons button.confirm',
  'ytm-confirm-dialog-renderer button.confirm',
  'button[aria-label="Yes" i]',
  'button[aria-label="Continue" i]',
  'button[aria-label*="continue" i]',
];

const IDLE_PROMPT_PATTERNS: readonly RegExp[] = [
  /video paused/i,
  /continue watching/i,
  /still watching/i,
  /still there/i,
  /playback paused/i,
  /weitersehen/i,
  /video pausiert/i,
  /continuer [àa] regarder/i,
  /vid[eé]o mise en pause/i,
  /seguir viendo/i,
  /v[ií]deo en pausa/i,
  /continuar assistindo/i,
  /continuare a guardare/i,
  /verder kijken/i,
  /продолжить просмотр/i,
  /動画が一時停止/,
  /視聴を続けますか/,
  /계속 시청/,
  /继续观看|繼續觀看/,
  /هل تريد مواصلة المشاهدة/,
];

const DESTRUCTIVE_DIALOG_PATTERN =
  /\b(delete|remove|clear history|unsubscribe|sign out|log out|block|report|discard|cancel subscription)\b/i;

const DISMISS_COOLDOWN_MS = 1500;

let watcherObserver: MutationObserver | null = null;
let watcherEnabled = false;
let lastDismissAt = 0;

function isIdleContinueDialog(dialog: HTMLElement): boolean {
  if (dialog.closest('[hidden], [aria-hidden="true"], [inert]')) {
    return false;
  }
  const text = (dialog.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return false;
  if (DESTRUCTIVE_DIALOG_PATTERN.test(text)) return false;
  if (!IDLE_PROMPT_PATTERNS.some(pattern => pattern.test(text))) return false;
  return isVisible(dialog);
}

function findConfirmButton(dialog: HTMLElement): HTMLElement | null {
  for (const selector of CONFIRM_BUTTON_SELECTORS) {
    const candidates = dialog.querySelectorAll<HTMLElement>(selector);
    for (const candidate of candidates) {
      if (candidate.closest('#cancel-button')) continue;
      if (isVisible(candidate) && isClickable(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

/**
 * Inspect active dialogs and dismiss a matching "Continue watching?" prompt once.
 * Returns true if a prompt was dismissed.
 */
export function tryDismissContinueWatchingPrompt(): boolean {
  if (!watcherEnabled) return false;

  const now = Date.now();
  if (now - lastDismissAt < DISMISS_COOLDOWN_MS) return false;

  const dialogs = document.querySelectorAll<HTMLElement>(DIALOG_SELECTOR);
  for (const dialog of dialogs) {
    if (!isIdleContinueDialog(dialog)) continue;

    const confirmBtn = findConfirmButton(dialog);
    if (!confirmBtn) continue;

    lastDismissAt = now;
    try {
      confirmBtn.click();
    } catch {
      return false;
    }

    const player = getPlayerElement();
    const video = player?.querySelector<HTMLVideoElement>('video') ?? document.querySelector<HTMLVideoElement>('video');
    if (video && video.paused && !video.ended && typeof video.play === 'function') {
      try {
        const res = video.play();
        if (res && typeof res.catch === 'function') {
          res.catch(() => { /* ignore autoplay restriction */ });
        }
      } catch {
        // Non-critical
      }
    }

    console.debug('[Ski] Dismissed "Continue watching?" idle prompt');
    return true;
  }

  return false;
}

/** Start watching for idle "Continue watching?" dialogs when enabled */
export function startIdlePromptWatcher(options: { enabled: boolean }): void {
  stopIdlePromptWatcher();
  watcherEnabled = options.enabled;
  if (!watcherEnabled) return;

  tryDismissContinueWatchingPrompt();

  const target = document.querySelector('ytd-popup-container') ?? document.body ?? document.documentElement;
  if (!target) return;

  watcherObserver = new MutationObserver(() => {
    tryDismissContinueWatchingPrompt();
  });
  watcherObserver.observe(target, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style', 'hidden', 'aria-hidden', 'opened'],
  });
}

/** Update live watcher state */
export function updateIdlePromptWatcher(options: { enabled: boolean }): void {
  if (options.enabled === watcherEnabled && (options.enabled ? watcherObserver !== null : true)) {
    if (options.enabled) tryDismissContinueWatchingPrompt();
    return;
  }
  startIdlePromptWatcher(options);
}

/** Disconnect idle prompt watcher and reset cooldown state */
export function stopIdlePromptWatcher(): void {
  watcherEnabled = false;
  if (watcherObserver) {
    watcherObserver.disconnect();
    watcherObserver = null;
  }
}

/** Reset internal cooldown (primarily for unit tests) */
export function resetIdlePromptState(): void {
  stopIdlePromptWatcher();
  lastDismissAt = 0;
}

