/**
 * Ad Effects module — Auto-Mute and Opaque Player Container Dimming during ads.
 *
 * Uses an Immediate-Enter / Debounced-Exit session state machine so audio stays
 * muted and the entire player container stays opaquely dimmed continuously across
 * consecutive ads (Ad 1 -> transition gap -> Ad 2 -> ...) until the final ad
 * finishes, then restores the exact pre-ad audio and visual state.
 */

import { isAdShowing } from './detector';

export const DIM_CLASS = 'ski-ad-dim';
export const DIM_STYLE_ID = 'ski-ad-dim-style';

/** Default grace hold across transition gaps between consecutive ads */
export const DEFAULT_CONSECUTIVE_HOLD_MS = 1200;
/** Extended grace hold when a multi-ad pod indicates another ad is coming */
export const MULTI_AD_HOLD_MS = 2500;
/** Short safety hold after the final ad in a known multi-ad pod ends */
export const FINAL_AD_HOLD_MS = 600;

const PLAYER_CONTAINER_SELECTOR =
  ':is(#movie_player, .html5-video-player, ytm-player, .player-container)';
const AD_POD_BADGE_SELECTOR =
  '.ytp-ad-badge__text, .ytp-ad-simple-ad-badge, .ytp-ad-text';
const AD_POD_COUNTER_REGEX =
  /(?:^|\D)(\d+)\s*(?:of|\/|von|de|sur|van|di|av|z|из)\s*(\d+)(?:\D|$)/i;

let effectsSessionActive = false;
let wasMutedBeforeAd: boolean | null = null;
let mutedByAdSession = false;
let pendingNextAdInPod = false;
let knownFinalAdInPod = false;
let restoreTimer: ReturnType<typeof setTimeout> | null = null;
let activePlayer: Element | null = null;
let activeOptions: AdEffectsOptions | null = null;

function buildDimStylesheet(): string {
  return (
    /* Ensure mobile wrapper custom elements establish a positioning context */
    ':is(ytm-player, .player-container).ski-ad-dim{position:relative;}' +
    /* Opaque blackout curtain covering the entire player div & ad/control clutter */
    `${PLAYER_CONTAINER_SELECTOR}.ski-ad-dim::after{` +
    'content:"";position:absolute;inset:0;' +
    'background:rgba(0,0,0,0.95);' +
    'z-index:2147483645;' +
    'pointer-events:none;' +
    'transition:opacity 0.12s ease;}' +
    /* Release stacking contexts on YouTube ad wrapper layers so non-skip clutter stays behind curtain */
    `${PLAYER_CONTAINER_SELECTOR}.ski-ad-dim :is(` +
    '.ytp-ad-module,.video-ads,.ytp-ad-player-overlay,' +
    '.ytp-ad-player-overlay-layout,.ytp-ad-player-overlay-layout__skip-or-preview-container' +
    '){z-index:auto!important;isolation:auto!important;}' +
    /* Keep the Skip button visible and bright above the blackout curtain for Manual Mode */
    `${PLAYER_CONTAINER_SELECTOR}.ski-ad-dim :is(` +
    '.ytp-ad-skip-button-container,.ytp-ad-skip-button-slot,.ytp-ad-skip-ad-slot,' +
    '.ytp-skip-ad-button,.ytp-ad-skip-button,.ytp-ad-skip-button-modern,' +
    '.skip-button,.ad-skip-button,button.skip-ad-button,' +
    'button[aria-label^="Skip" i],[role="button"][aria-label^="Skip" i]' +
    '){z-index:2147483647!important;}'
  );
}

function ensureDimStyle(): void {
  if (document.getElementById(DIM_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = DIM_STYLE_ID;
  style.textContent = buildDimStylesheet();
  (document.head ?? document.documentElement).appendChild(style);
}

function syncMainWorldMute(muted: boolean): void {
  try {
    document.dispatchEvent(new CustomEvent('__ski_mute', { detail: { muted } }));
  } catch {
    // Non-critical — direct video.muted still works
  }
}

function findPlayerVideo(player: Element | null): HTMLVideoElement | null {
  return (
    player?.querySelector<HTMLVideoElement>('video') ??
    document.querySelector<HTMLVideoElement>('#movie_player video, .html5-video-player video, ytm-player video')
  );
}

function applyDimClass(player: Element): void {
  if (!player.classList.contains(DIM_CLASS)) {
    player.classList.add(DIM_CLASS);
  }
}

function removeDimClass(player?: Element | null): void {
  if (player) {
    if (player.classList.contains(DIM_CLASS)) {
      player.classList.remove(DIM_CLASS);
    }
    return;
  }
  document.querySelectorAll(`.${DIM_CLASS}`).forEach(el => el.classList.remove(DIM_CLASS));
}

function cancelRestoreTimer(): void {
  if (restoreTimer !== null) {
    clearTimeout(restoreTimer);
    restoreTimer = null;
  }
}

function updateAdPodStatus(player: Element): void {
  const badges = player.querySelectorAll(AD_POD_BADGE_SELECTOR);
  for (const badge of badges) {
    const text = badge.textContent?.trim();
    if (!text) continue;
    const match = AD_POD_COUNTER_REGEX.exec(text);
    if (!match) continue;
    const current = Number(match[1]);
    const total = Number(match[2]);
    if (current >= 1 && total >= 2) {
      pendingNextAdInPod = current < total;
      knownFinalAdInPod = current >= total;
      return;
    }
  }
}

function enforceMute(player: Element): void {
  const video = findPlayerVideo(player);
  if (!video) return;

  if (wasMutedBeforeAd === null) {
    wasMutedBeforeAd = video.muted;
  }
  mutedByAdSession = true;

  if (!video.muted) {
    video.muted = true;
    syncMainWorldMute(true);
  }
}

function restoreMuteNow(player: Element | null): void {
  if (!mutedByAdSession && wasMutedBeforeAd === null) return;

  const targetMuted = wasMutedBeforeAd;
  if (mutedByAdSession && targetMuted !== null) {
    const video = findPlayerVideo(player);
    if (video && video.muted !== targetMuted) {
      video.muted = targetMuted;
      syncMainWorldMute(targetMuted);
    }
  }

  mutedByAdSession = false;
  wasMutedBeforeAd = null;
}

function getExitHoldMs(): number {
  if (pendingNextAdInPod) return MULTI_AD_HOLD_MS;
  if (knownFinalAdInPod) return FINAL_AD_HOLD_MS;
  return DEFAULT_CONSECUTIVE_HOLD_MS;
}

function finishAdSession(): void {
  restoreTimer = null;
  const player = activePlayer;
  const options = activeOptions;

  // If another ad started right as the hold timer fired, keep the session active
  if (player && player.isConnected && options && options.enabled && isAdShowing(player)) {
    syncAdEffects(player, true, options);
    return;
  }

  clearAdEffects(player);
}

export interface AdEffectsOptions {
  enabled: boolean;
  muteAds: boolean;
  dimAds: boolean;
}

/**
 * Synchronize ad audio muting and opaque container dimming with the current ad state.
 * Enters immediately on ad start and holds across brief inter-ad gaps until the
 * final ad finishes.
 */
export function syncAdEffects(
  player: Element | null,
  adActive: boolean,
  options: AdEffectsOptions,
): void {
  if (!player || !options.enabled || (!options.muteAds && !options.dimAds)) {
    clearAdEffects(player);
    return;
  }

  // Handle individual effect toggles turned off mid-session immediately
  if (!options.muteAds && mutedByAdSession) {
    restoreMuteNow(player);
  }
  if (!options.dimAds) {
    removeDimClass(player);
  }

  if (adActive) {
    cancelRestoreTimer();
    effectsSessionActive = true;
    activePlayer = player;
    activeOptions = options;
    updateAdPodStatus(player);

    if (options.muteAds) {
      enforceMute(player);
    }
    if (options.dimAds) {
      ensureDimStyle();
      applyDimClass(player);
    }
    return;
  }

  // adActive === false
  if (!effectsSessionActive) {
    removeDimClass(player);
    return;
  }

  // Hold mute + opaque dimming across inter-ad transition gaps until last ad ends
  activePlayer = player;
  activeOptions = options;

  if (options.muteAds) {
    enforceMute(player);
  }
  if (options.dimAds) {
    ensureDimStyle();
    applyDimClass(player);
  }

  if (restoreTimer === null) {
    restoreTimer = setTimeout(finishAdSession, getExitHoldMs());
  }
}

/**
 * Immediately restore pre-ad audio, remove opaque dimming, and clear any pending hold timer.
 */
export function clearAdEffects(player?: Element | null): void {
  cancelRestoreTimer();
  const targetPlayer = player ?? activePlayer ?? null;
  restoreMuteNow(targetPlayer);
  removeDimClass(targetPlayer);
  if (targetPlayer && activePlayer && targetPlayer !== activePlayer) {
    removeDimClass(activePlayer);
  }
  effectsSessionActive = false;
  pendingNextAdInPod = false;
  knownFinalAdInPod = false;
  activePlayer = null;
  activeOptions = null;
}

/** Reset internal session & timer state (primarily for unit tests and navigation) */
export function resetAdEffectsState(): void {
  cancelRestoreTimer();
  effectsSessionActive = false;
  wasMutedBeforeAd = null;
  mutedByAdSession = false;
  pendingNextAdInPod = false;
  knownFinalAdInPod = false;
  activePlayer = null;
  activeOptions = null;
}
