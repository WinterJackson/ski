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
  isAdShowing,
  isVisible,
  getPlayerElement,
  seekAdVideoIfStillShowing,
} from './detector';
import { syncAdEffects, clearAdEffects, type AdEffectsOptions } from './adEffects';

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
 * Listen for YouTube SPA navigation events.
 * Returns an unsubscribe function.
 */
export function onYouTubeNavigate(callback: NavigationCallback): () => void {
  const handler = () => callback();
  document.addEventListener('yt-navigate-finish', handler);
  return () => document.removeEventListener('yt-navigate-finish', handler);
}

// ----- Auto-skip state machine (opt-in) -----

type SkipState = 'idle' | 'watching_ad' | 'cooldown' | 'watching_consecutive';

const SAFETY_POLL_MS = 500;
const COOLDOWN_MS = 1500;
const CONSECUTIVE_GRACE_MS = 2500;
const MAX_AD_WAIT_MS = 30_000;

let playerObserver: MutationObserver | null = null;
let adModuleObserver: MutationObserver | null = null;
let adModuleTarget: Element | null = null;
let safetyPollTimer: ReturnType<typeof setInterval> | null = null;
let attachRetryTimer: ReturnType<typeof setTimeout> | null = null;
let escalationTimer: ReturnType<typeof setTimeout> | null = null;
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

function stripDimClass(className: string): string {
  return className.replace(/\bski-ad-dim\b/g, '').replace(/\s+/g, ' ').trim();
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
  if (escalationTimer) {
    clearTimeout(escalationTimer);
    escalationTimer = null;
  }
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

function ensureAdModuleObserver(player: Element, onSkip?: AutoSkipCallback): void {
  const target =
    player.querySelector('.ytp-ad-module, .video-ads, .ytp-ad-player-overlay, .ytp-ad-player-overlay-layout') ??
    player;
  if (adModuleObserver && adModuleTarget === target) return;

  if (adModuleObserver) {
    adModuleObserver.disconnect();
  }
  adModuleTarget = target;
  adModuleObserver = new MutationObserver(() => {
    scheduleFrameCheck(player, onSkip);
  });
  adModuleObserver.observe(target, {
    childList: true,
    subtree: true,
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

  // Retry up to 10 times over 5 seconds if player DOM hasn't rendered yet
  let retries = 0;
  const tryAttach = () => {
    attachRetryTimer = null;
    const player = getPlayerElement();
    if (player) {
      attachAutoSkip(player, config.onSkip);
    } else if (retries < 10) {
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
    syncAdEffects(player, adActive, currentConfig.effects);
    if (!currentConfig.autoSkip) {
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
        if (currentClass === lastEvaluatedClass) return;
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
  syncAdEffects(player, adActive, currentConfig.effects);

  if (!currentConfig.autoSkip) {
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

  syncAdEffects(player, adActive, currentConfig.effects);

  if (!currentConfig.autoSkip) {
    detachAdWatchers();
    return;
  }

  if (!adActive) {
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
    return;
  }

  adGoneSince = 0;
  ensureAdModuleObserver(player, onSkip);

  // Hard timeout after 30s of continuous ad playback (e.g. unskippable ad)
  if (adActiveSince > 0 && now - adActiveSince > MAX_AD_WAIT_MS) {
    detachAdWatchers();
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

  clickSkipButton(button);
  if (!countedCurrentAd) {
    countedCurrentAd = true;
    lastSkippedButton = button;
    sawGapAfterSkip = false;
    onSkip?.();
  }
  skipState = 'cooldown';
  cooldownUntil = now + COOLDOWN_MS;
  adActiveSince = now;

  // If YouTube ignores untrusted DOM clicks, escalate safely after 350ms
  // only if this exact ad button is still showing.
  if (escalationTimer) clearTimeout(escalationTimer);
  escalationTimer = setTimeout(() => {
    escalationTimer = null;
    if (player.isConnected && player.classList.contains(AD_SHOWING_CLASS) && findSkipButton() === button) {
      seekAdVideoIfStillShowing();
    }
  }, 350);
}
