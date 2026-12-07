/**
 * Observer module — SPA navigation hooks and unified auto-skip state machine.
 *
 * YouTube does not reload between videos, so we listen for yt-navigate-finish
 * to reset state. Auto-skip uses a two-tier MutationObserver:
 * 1. Outer observer on the player element watching `class` changes.
 * 2. Scoped inner observer on `.ytp-ad-module, .video-ads` (falling back to
 *    player) watching attribute/subtree changes, debounced via requestAnimationFrame
 *    for <16ms reaction time with zero idle polling.
 */

import { AD_SHOWING_CLASS } from './selectors';
import {
  findSkipButton,
  clickSkipButton,
  triggerMainWorldSkipFallback,
  isAdShowing,
  isVisible,
  getPlayerElement,
  seekAdVideoIfStillShowing,
} from './detector';
import {
  syncAdEffects,
  clearAdEffects,
  syncSkipButtonVisibility,
  clearSkipButtonElevation,
  DIM_CLASS,
  CURTAIN_ATTR,
  type AdEffectsOptions,
} from './adEffects';

/** Callback for when navigation occurs */
export type NavigationCallback = () => void;

/** Callback for when auto-skip fires */
export type AutoSkipCallback = () => void;

export interface PlayerObserverConfig {
  autoSkip: boolean;
  effects: AdEffectsOptions;
  onSkip?: AutoSkipCallback;
}

/**
 * Listen for YouTube SPA navigation events across desktop (yt-navigate-finish),
 * mobile web m.youtube.com (state-navigateend), and TV/history navigation
 * (popstate / hashchange). Deduplicates bursts within 80ms.
 */
export function onYouTubeNavigate(callback: NavigationCallback): () => void {
  let lastFiredAt = 0;
  const handler = () => {
    const now = Date.now();
    if (now - lastFiredAt < 80) return;
    lastFiredAt = now;
    callback();
  };
  document.addEventListener('yt-navigate-finish', handler);
  document.addEventListener('state-navigateend', handler);
  window.addEventListener('state-navigateend', handler);
  window.addEventListener('popstate', handler);
  window.addEventListener('hashchange', handler);

  // Navigation API catches history.pushState / Shorts swipes natively without polling
  const navApi = (window as unknown as {
    navigation?: {
      addEventListener?: (type: string, listener: () => void) => void;
      removeEventListener?: (type: string, listener: () => void) => void;
    };
  }).navigation;
  navApi?.addEventListener?.('navigatesuccess', handler);

  return () => {
    document.removeEventListener('yt-navigate-finish', handler);
    document.removeEventListener('state-navigateend', handler);
    window.removeEventListener('state-navigateend', handler);
    window.removeEventListener('popstate', handler);
    window.removeEventListener('hashchange', handler);
    navApi?.removeEventListener?.('navigatesuccess', handler);
  };
}

// ----- Auto-skip state machine (opt-in) -----

type SkipState = 'idle' | 'watching_ad' | 'cooldown' | 'watching_consecutive';

const SAFETY_POLL_MS = 500;
const COOLDOWN_MS = 1500;
const CONSECUTIVE_GRACE_MS = 2500;
const MAX_AD_WAIT_MS = 30_000;
export const AUTO_SKIP_MIN_DELAY_MS = 150;
export const AUTO_SKIP_MAX_DELAY_MS = 400;

let playerObserver: MutationObserver | null = null;
let adModuleObserver: MutationObserver | null = null;
let adModuleTarget: Element | null = null;
let safetyPollTimer: ReturnType<typeof setInterval> | null = null;
let attachRetryTimer: ReturnType<typeof setTimeout> | null = null;
let autoSkipDelayTimer: ReturnType<typeof setTimeout> | null = null;
let pendingAutoSkipButton: HTMLElement | null = null;
let escalationTimer: ReturnType<typeof setTimeout> | null = null;
let seekEscalationTimer: ReturnType<typeof setTimeout> | null = null;
let rafId: number | null = null;
let playerEvalRafId: number | null = null;
let lastEvaluatedClass: string | null = null;

let skipState: SkipState = 'idle';
let cooldownUntil = 0;
let adGoneSince = 0;
let adActiveSince = 0;
let countedCurrentAd = false;
let lastSkippedButton: HTMLElement | null = null;
let sawGapAfterSkip = false;

let currentConfig: PlayerObserverConfig = {
  autoSkip: false,
  effects: { enabled: true, muteAds: false, dimAds: false },
};

const DIM_CLASS_REGEX = new RegExp(`\\b${DIM_CLASS}\\b`, 'g');

function stripDimClass(className: string): string {
  return className.replace(DIM_CLASS_REGEX, '').replace(/\s+/g, ' ').trim();
}

function nextAutoSkipDelayMs(): number {
  return (
    AUTO_SKIP_MIN_DELAY_MS +
    Math.floor(Math.random() * (AUTO_SKIP_MAX_DELAY_MS - AUTO_SKIP_MIN_DELAY_MS + 1))
  );
}

function clearPendingAutoSkip(): void {
  if (autoSkipDelayTimer) {
    clearTimeout(autoSkipDelayTimer);
    autoSkipDelayTimer = null;
  }
  pendingAutoSkipButton = null;
}

function clearEscalationTimers(): void {
  if (escalationTimer) {
    clearTimeout(escalationTimer);
    escalationTimer = null;
  }
  if (seekEscalationTimer) {
    clearTimeout(seekEscalationTimer);
    seekEscalationTimer = null;
  }
}

function resetAdTracking(): void {
  countedCurrentAd = false;
  lastSkippedButton = null;
  sawGapAfterSkip = false;
}

function requestNextFrame(fn: () => void): number {
  if (typeof requestAnimationFrame === 'function') {
    return requestAnimationFrame(fn);
  }
  return setTimeout(fn, 16) as unknown as number;
}

function cancelScheduledFrame(id: number): void {
  if (typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(id);
  } else {
    clearTimeout(id);
  }
}

function scheduleFrameCheck(player: Element, onSkip?: AutoSkipCallback): void {
  if (rafId !== null) return;
  rafId = requestNextFrame(() => {
    rafId = null;
    attemptSkip(player, onSkip);
  });
}

function detachAdWatchers(): void {
  if (adModuleObserver) {
    adModuleObserver.disconnect();
    adModuleObserver = null;
  }
  adModuleTarget = null;
  if (safetyPollTimer) {
    clearInterval(safetyPollTimer);
    safetyPollTimer = null;
  }
  clearPendingAutoSkip();
  clearEscalationTimers();
  if (rafId !== null) {
    cancelScheduledFrame(rafId);
    rafId = null;
  }
  skipState = 'idle';
  cooldownUntil = 0;
  adGoneSince = 0;
  adActiveSince = 0;
  resetAdTracking();
}

function getEffectiveAdOptions(config: PlayerObserverConfig = currentConfig): AdEffectsOptions {
  return {
    ...config.effects,
    revealSkipButton: config.effects.revealSkipButton ?? !config.autoSkip,
  };
}

function isInsideCurtain(node: Node | null): boolean {
  if (!node) return false;
  const el = node instanceof Element ? node : node.parentElement;
  return Boolean(el?.closest(`[${CURTAIN_ATTR}="true"]`));
}

function isPureCurtainMutation(mutations: MutationRecord[]): boolean {
  if (mutations.length === 0) return false;
  return mutations.every(
    m =>
      isInsideCurtain(m.target) ||
      (m.type === 'childList' &&
        Array.from(m.addedNodes).every(n => n instanceof Element && n.hasAttribute(CURTAIN_ATTR)) &&
        Array.from(m.removedNodes).every(n => n instanceof Element && n.hasAttribute(CURTAIN_ATTR))),
  );
}

function ensureAdModuleObserver(player: Element, onSkip?: AutoSkipCallback): void {
  const target =
    player.querySelector(
      '.ytp-ad-module, .video-ads, .ytp-ad-player-overlay, .ytp-ad-player-overlay-layout, .ytp-ad-action-interstitial, ytm-ad-player-overlay-renderer, ytlr-ad-overlay'
    ) ?? player;
  if (adModuleObserver && adModuleTarget === target) return;

  if (adModuleObserver) {
    adModuleObserver.disconnect();
  }
  adModuleTarget = target;
  adModuleObserver = new MutationObserver((mutations) => {
    if (isPureCurtainMutation(mutations)) return;
    scheduleFrameCheck(player, onSkip);
  });
  adModuleObserver.observe(target, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['style', 'class', 'disabled', 'aria-disabled', 'hidden'],
  });
}

/**
 * Start watching the YouTube player for ad state (auto-skip, auto-mute, dimming).
 */
export function startPlayerObserver(config: PlayerObserverConfig): void {
  stopAutoSkip();
  currentConfig = config;

  if (!config.effects.enabled || (!config.autoSkip && !config.effects.muteAds && !config.effects.dimAds)) {
    return;
  }

  // Retry up to 20 times over 10 seconds if player DOM hasn't rendered yet (covers slow mobile/TV connections)
  let retries = 0;
  const tryAttach = () => {
    attachRetryTimer = null;
    const player = getPlayerElement();
    if (player) {
      attachAutoSkip(player, config.onSkip);
    } else if (retries < 20) {
      retries++;
      attachRetryTimer = setTimeout(tryAttach, 500);
    }
  };
  tryAttach();
}

/**
 * Update observer config live without tearing down the player observer unless needed.
 */
export function updatePlayerObserverConfig(config: PlayerObserverConfig): void {
  const wasNeeded =
    currentConfig.effects.enabled &&
    (currentConfig.autoSkip || currentConfig.effects.muteAds || currentConfig.effects.dimAds);
  const isNeeded =
    config.effects.enabled &&
    (config.autoSkip || config.effects.muteAds || config.effects.dimAds);

  currentConfig = config;

  if (!isNeeded) {
    stopAutoSkip();
    return;
  }

  if (!wasNeeded || !playerObserver) {
    startPlayerObserver(config);
    return;
  }

  const player = getPlayerElement();
  if (player) {
    const adActive = isAdShowing(player);
    syncAdEffects(player, adActive, getEffectiveAdOptions());
    if (!currentConfig.autoSkip && !currentConfig.effects.dimAds) {
      detachAdWatchers();
    } else {
      evaluateAdState(player, currentConfig.onSkip);
    }
  }
}

/**
 * Start the auto-skip observer (backwards-compatible wrapper).
 */
export function startAutoSkip(onSkip?: AutoSkipCallback): void {
  startPlayerObserver({
    autoSkip: true,
    effects: currentConfig.effects,
    onSkip,
  });
}

/** Stop all player/ad observers, timers, and restore any active ad effects */
export function stopAutoSkip(): void {
  if (attachRetryTimer) {
    clearTimeout(attachRetryTimer);
    attachRetryTimer = null;
  }
  if (playerEvalRafId !== null) {
    cancelScheduledFrame(playerEvalRafId);
    playerEvalRafId = null;
  }
  lastEvaluatedClass = null;
  if (playerObserver) {
    playerObserver.disconnect();
    playerObserver = null;
  }
  clearAdEffects(getPlayerElement());
  detachAdWatchers();
}

function schedulePlayerEval(player: Element, onSkip?: AutoSkipCallback): void {
  if (playerEvalRafId !== null) return;
  playerEvalRafId = requestNextFrame(() => {
    playerEvalRafId = null;
    if (!playerObserver) return;
    if (!player.isConnected) {
      startPlayerObserver(currentConfig);
      return;
    }
    evaluateAdState(player, onSkip);
  });
}

function attachAutoSkip(player: Element, onSkip?: AutoSkipCallback): void {
  lastEvaluatedClass = null;
  playerObserver = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === 'attributes' && mutation.attributeName === 'class') {
        const currentClass = stripDimClass(player.className.toString());
        const dimMissing =
          currentConfig.effects.enabled &&
          currentConfig.effects.dimAds &&
          !player.classList.contains(DIM_CLASS) &&
          isAdShowing(player);
        if (currentClass === lastEvaluatedClass && !dimMissing) return;
        schedulePlayerEval(player, onSkip);
        return;
      }
    }
  });

  playerObserver.observe(player, {
    attributes: true,
    attributeFilter: ['class'],
  });

  // Evaluate immediately in case an ad is already showing
  evaluateAdState(player, onSkip);
}

function evaluateAdState(player: Element, onSkip?: AutoSkipCallback): void {
  lastEvaluatedClass = stripDimClass(player.className.toString());
  const adActive = isAdShowing(player);
  const now = Date.now();

  // Always sync audio muting & video dimming first (works even when autoSkip is OFF)
  syncAdEffects(player, adActive, getEffectiveAdOptions());

  const needsAdWatchers = currentConfig.autoSkip || currentConfig.effects.dimAds;
  if (!needsAdWatchers) {
    return;
  }

  if (adActive) {
    adGoneSince = 0;
    if (skipState === 'idle') {
      skipState = 'watching_ad';
      adActiveSince = now;
      ensureAdModuleObserver(player, onSkip);
      if (!safetyPollTimer) {
        safetyPollTimer = setInterval(() => attemptSkip(player, onSkip), SAFETY_POLL_MS);
      }
    } else if (skipState === 'watching_consecutive') {
      skipState = 'watching_ad';
      adActiveSince = now;
      ensureAdModuleObserver(player, onSkip);
    }
    scheduleFrameCheck(player, onSkip);
  } else {
    resetAdTracking();
    if (skipState === 'watching_ad' || skipState === 'cooldown') {
      skipState = 'watching_consecutive';
      adGoneSince = now;
    } else if (
      skipState === 'watching_consecutive' &&
      now - adGoneSince >= CONSECUTIVE_GRACE_MS
    ) {
      detachAdWatchers();
    }
  }
}

function checkForNewAdWhileShowing(): void {
  if (!countedCurrentAd) return;

  if (lastSkippedButton && (!lastSkippedButton.isConnected || !isVisible(lastSkippedButton))) {
    sawGapAfterSkip = true;
  }

  // Only reset after cooldown has elapsed so Ad 1 teardown never triggers a double-count
  if (sawGapAfterSkip && Date.now() >= cooldownUntil) {
    resetAdTracking();
  }
}

function attemptSkip(player: Element, onSkip?: AutoSkipCallback): void {
  if (!player.isConnected) {
    startPlayerObserver(currentConfig);
    return;
  }

  const adActive = isAdShowing(player);
  const now = Date.now();

  syncAdEffects(player, adActive, getEffectiveAdOptions());

  if (!currentConfig.autoSkip && !currentConfig.effects.dimAds) {
    detachAdWatchers();
    return;
  }

  if (!adActive) {
    resetAdTracking();
    clearPendingAutoSkip();
    clearSkipButtonElevation(player);
    if (skipState === 'watching_ad' || skipState === 'cooldown') {
      skipState = 'watching_consecutive';
      adGoneSince = now;
    } else if (
      skipState === 'watching_consecutive' &&
      now - adGoneSince >= CONSECUTIVE_GRACE_MS
    ) {
      detachAdWatchers();
    }
    return;
  }

  adGoneSince = 0;
  ensureAdModuleObserver(player, onSkip);

  // Hard timeout after 30s of continuous ad playback (e.g. unskippable ad)
  if (adActiveSince > 0 && now - adActiveSince > MAX_AD_WAIT_MS) {
    detachAdWatchers();
    return;
  }

  // Manual Mode with Dimming: reveal the ready Skip button above the blackout curtain without clicking it
  if (!currentConfig.autoSkip) {
    if (currentConfig.effects.dimAds) {
      syncSkipButtonVisibility(player);
    }
    return;
  }

  checkForNewAdWhileShowing();

  const button = findSkipButton();
  if (!button) {
    if (countedCurrentAd) {
      sawGapAfterSkip = true;
    }
    return;
  }

  // Only enforce cooldown on the SAME button element; a brand-new button
  // (e.g. Ad 2 or a companion card's Skip button) is clicked & counted immediately.
  if (skipState === 'cooldown' && now < cooldownUntil && button === lastSkippedButton) {
    return;
  }
  skipState = 'watching_ad';

  if (countedCurrentAd && button !== lastSkippedButton) {
    resetAdTracking();
  }

  // Wait a human-paced 150-400 ms after the button becomes clickable before dispatching clicks
  if (autoSkipDelayTimer !== null && pendingAutoSkipButton === button) {
    return;
  }
  clearPendingAutoSkip();
  pendingAutoSkipButton = button;
  autoSkipDelayTimer = setTimeout(() => {
    autoSkipDelayTimer = null;
    pendingAutoSkipButton = null;
    if (!currentConfig.autoSkip || !player.isConnected || !isAdShowing(player)) {
      return;
    }
    const readyButton = findSkipButton();
    if (!readyButton || !player.contains(readyButton)) {
      return;
    }

    clickSkipButton(readyButton);
    clearSkipButtonElevation(player);
    const clickAt = Date.now();
    if (!countedCurrentAd) {
      countedCurrentAd = true;
      lastSkippedButton = readyButton;
      sawGapAfterSkip = false;
      onSkip?.();
    }
    skipState = 'cooldown';
    cooldownUntil = clickAt + COOLDOWN_MS;
    adActiveSince = clickAt;

    // Two-stage fallback ONLY if the primary DOM click left this same Skip button active
    clearEscalationTimers();
    escalationTimer = setTimeout(() => {
      escalationTimer = null;
      if (player.isConnected && isAdShowing(player) && findSkipButton() === readyButton) {
        triggerMainWorldSkipFallback();
        seekEscalationTimer = setTimeout(() => {
          seekEscalationTimer = null;
          if (
            player.isConnected &&
            player.classList.contains(AD_SHOWING_CLASS) &&
            findSkipButton() === readyButton
          ) {
            seekAdVideoIfStillShowing();
          }
        }, 220);
      }
    }, 150);
  }, nextAutoSkipDelayMs());
}
