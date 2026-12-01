/**
 * Ad Effects module — Auto-Mute and Opaque Player Container Dimming during ads.
 *
 * Uses an Immediate-Enter / Debounced-Exit session state machine so audio stays
 * muted and the entire player container stays opaquely dimmed continuously across
 * consecutive ads (Ad 1 -> transition gap -> Ad 2 -> ...) until the final ad
 * finishes, then restores the exact pre-ad audio and visual state.
 */

import { isAdShowing, findSkipButton } from './detector';

export const DIM_CLASS = 'ski-ad-dim';
export const DIM_STYLE_ID = 'ski-ad-dim-style';
export const DIM_OPACITY_VAR = '--ski-dim-opacity';
export const MANUAL_DIM_ATTR = 'data-ski-manual';
export const CURTAIN_ATTR = 'data-ski-curtain';
export const SKIP_VISIBLE_ATTR = 'data-ski-skip-visible';
export const SKIP_BRANCH_ATTR = 'data-ski-skip-branch';
export const SKIP_STATIC_ATTR = 'data-ski-skip-static';

/** Default grace hold across transition gaps between consecutive ads */
export const DEFAULT_CONSECUTIVE_HOLD_MS = 1200;
/** Extended grace hold when a multi-ad pod indicates another ad is coming */
export const MULTI_AD_HOLD_MS = 2500;
/** Short safety hold after the final ad in a known multi-ad pod ends */
export const FINAL_AD_HOLD_MS = 600;

const PLAYER_CONTAINER_SELECTOR =
  ':is(#movie_player, #shorts-player, .html5-video-player, ytm-player, ytlr-player, .player-container)';
const AD_POD_BADGE_SELECTOR =
  '.ytp-ad-badge__text, .ytp-ad-badge__text--clean-player, .ytp-ad-badge--clean-player, .ytp-ad-simple-ad-badge, .ytp-ad-text, .ytp-ad-text--clean-player, .ytp-ad-player-overlay-layout__ad-info-container';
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
let lastAppliedAlpha: number | null = null;

function normalizeDimAlpha(dimOpacity?: number): number {
  const pct =
    typeof dimOpacity === 'number' && Number.isFinite(dimOpacity)
      ? Math.min(100, Math.max(10, Math.round(dimOpacity)))
      : 100;
  return pct / 100;
}

function syncDimOpacityVar(dimOpacity?: number): void {
  const alpha = normalizeDimAlpha(dimOpacity);
  if (alpha === lastAppliedAlpha) return;
  lastAppliedAlpha = alpha;
  document.documentElement.style.setProperty(DIM_OPACITY_VAR, String(alpha));
}

const AD_WRAPPER_SELECTORS =
  '.ytp-ad-module,.video-ads,.ytp-ad-player-overlay,' +
  '.ytp-ad-player-overlay-layout,.ytp-ad-player-overlay-layout__skip-or-preview-container,' +
  '.ytp-ad-action-interstitial,.ytp-ad-action-interstitial-background-container,' +
  `.ytp-ad-action-interstitial-slot,[class*="ytp-ad-action-interstitial"]:not([${SKIP_VISIBLE_ATTR}="true"]),` +
  '.ytp-ad-player-overlay-layout__player-card-container,' +
  '.ytp-ad-player-overlay-layout__ad-info-container,.ytp-ad-player-overlay-instream-user-info,' +
  'ytm-ad-player-overlay-renderer,ytm-ad-action-interstitial-renderer,ytlr-ad-overlay';

function buildDimStylesheet(): string {
  const manualPlayer = `${PLAYER_CONTAINER_SELECTOR}.ski-ad-dim[${MANUAL_DIM_ATTR}="true"]`;
  return (
    /* Ensure mobile & TV wrapper custom elements establish a positioning context and solid black backing */
    ':is(ytm-player, ytlr-player, .player-container).ski-ad-dim{position:relative!important;}' +
    `${PLAYER_CONTAINER_SELECTOR}.ski-ad-dim{background:#000!important;background-color:#000!important;}` +
    /* Solid blackout curtain covering the entire player div via both ::after and physical curtain node */
    `${PLAYER_CONTAINER_SELECTOR}.ski-ad-dim::after,${PLAYER_CONTAINER_SELECTOR}.ski-ad-dim > [${CURTAIN_ATTR}="true"]{` +
    'content:""!important;display:block!important;position:absolute!important;inset:0!important;' +
    'width:100%!important;height:100%!important;' +
    `background:rgba(0,0,0,var(${DIM_OPACITY_VAR},1))!important;` +
    'z-index:2147483645!important;opacity:1!important;visibility:visible!important;' +
    'pointer-events:none!important;}' +
    /* Keep full-player YouTube ad & interstitial wrapper layers transparent so no white/card backdrop can leak above curtain */
    `${PLAYER_CONTAINER_SELECTOR}.ski-ad-dim :is(${AD_WRAPPER_SELECTORS}){` +
    'background:transparent!important;background-color:transparent!important;box-shadow:none!important;z-index:auto!important;isolation:auto!important;}' +
    /* Suppress pseudo-element backdrops on elevated full-player ad/interstitial containers */
    `${manualPlayer} :is(${AD_WRAPPER_SELECTORS})::before,${manualPlayer} :is(${AD_WRAPPER_SELECTORS})::after{` +
    'content:none!important;opacity:0!important;}' +
    /* Manual Mode only: elevate ALL ancestors on the Skip button branch above z-index 2147483645 (overrides contain/transform/opacity stacking contexts) */
    `${manualPlayer} [${SKIP_BRANCH_ATTR}="true"]{` +
    'z-index:2147483646!important;opacity:1!important;}' +
    /* Keep non-skip siblings inside an elevated branch dimmed consistently with the blackout curtain */
    `${manualPlayer} [${SKIP_BRANCH_ATTR}="true"] > :not([${SKIP_BRANCH_ATTR}="true"]):not([${SKIP_VISIBLE_ATTR}="true"]){` +
    `opacity:calc(1 - var(${DIM_OPACITY_VAR},1))!important;pointer-events:none!important;}` +
    /* Ensure static wrappers/buttons can participate in z-index stacking when needed */
    `${manualPlayer} [${SKIP_STATIC_ATTR}="true"]{position:relative!important;}` +
    /* Manual Mode only: keep the Skip button visible, bright, and high-contrast above the blackout curtain */
    `${manualPlayer} :is(` +
    `[${SKIP_VISIBLE_ATTR}="true"],` +
    '.ytp-ad-skip-button-container,.ytp-ad-skip-button-slot,.ytp-ad-skip-ad-slot,' +
    '.ytp-skip-ad-button,.ytp-ad-skip-button,.ytp-ad-skip-button-modern,' +
    '.ytp-ad-action-interstitial-skip-button,' +
    '.skip-button,.ad-skip-button,button.skip-ad-button,' +
    'ytm-skip-ad-button,ytlr-skip-ad-button,' +
    'button[aria-label^="Skip" i],[role="button"][aria-label^="Skip" i]' +
    '){z-index:2147483647!important;}' +
    `${manualPlayer} [${SKIP_VISIBLE_ATTR}="true"]{` +
    'opacity:1!important;visibility:visible!important;' +
    'box-shadow:0 0 0 1px rgba(255,255,255,0.35),0 4px 16px rgba(0,0,0,0.75)!important;}' +
    `${manualPlayer} [${SKIP_VISIBLE_ATTR}="true"] *{visibility:visible!important;}`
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
    document.querySelector<HTMLVideoElement>(
      '#movie_player video, #shorts-player video, .html5-video-player:not(#inline-preview-player) video, ytm-player video, ytlr-player video'
    )
  );
}

function ensureCurtainElement(player: Element): void {
  const existing = player.querySelector<HTMLElement>(`:scope > [${CURTAIN_ATTR}="true"]`);
  if (existing) {
    if (existing !== player.lastElementChild) {
      player.appendChild(existing);
    }
    return;
  }
  const curtain = document.createElement('div');
  curtain.setAttribute(CURTAIN_ATTR, 'true');
  curtain.setAttribute('aria-hidden', 'true');
  player.appendChild(curtain);
}

function removeCurtainElement(player: Element): void {
  player.querySelectorAll(`[${CURTAIN_ATTR}]`).forEach(el => el.remove());
}

function applyDimClass(player: Element, revealSkipButton: boolean): void {
  if (!player.classList.contains(DIM_CLASS)) {
    player.classList.add(DIM_CLASS);
  }
  if (revealSkipButton) {
    if (player.getAttribute(MANUAL_DIM_ATTR) !== 'true') {
      player.setAttribute(MANUAL_DIM_ATTR, 'true');
    }
  } else if (player.hasAttribute(MANUAL_DIM_ATTR)) {
    player.removeAttribute(MANUAL_DIM_ATTR);
  }
  ensureCurtainElement(player);
}

function removeDimClass(player?: Element | null): void {
  if (player) {
    if (player.classList.contains(DIM_CLASS)) {
      player.classList.remove(DIM_CLASS);
    }
    if (player.hasAttribute(MANUAL_DIM_ATTR)) {
      player.removeAttribute(MANUAL_DIM_ATTR);
    }
    removeCurtainElement(player);
    return;
  }
  document.querySelectorAll(`.${DIM_CLASS}, [${MANUAL_DIM_ATTR}]`).forEach(el => {
    el.classList.remove(DIM_CLASS);
    el.removeAttribute(MANUAL_DIM_ATTR);
    removeCurtainElement(el);
  });
}

function clearAttr(root: ParentNode, attr: string): void {
  root.querySelectorAll(`[${attr}]`).forEach(el => el.removeAttribute(attr));
}

/**
 * Clear dynamic Skip-button stacking attributes inside the player.
 */
export function clearSkipButtonElevation(player?: Element | null): void {
  const root: ParentNode = player ?? document;
  clearAttr(root, SKIP_VISIBLE_ATTR);
  clearAttr(root, SKIP_BRANCH_ATTR);
  clearAttr(root, SKIP_STATIC_ATTR);
}

/**
 * Locate the currently ready Skip button (using all 4 detection layers) and
 * elevate it plus its ancestor branch inside `player` above the opaque curtain.
 * Safe to call repeatedly; skips work if the same button is already elevated.
 */
export function syncSkipButtonVisibility(player: Element | null): HTMLElement | null {
  if (!player || !player.isConnected) return null;

  const button = findSkipButton();
  if (!button || !player.contains(button)) {
    if (player.querySelector(`[${SKIP_VISIBLE_ATTR}]`)) {
      clearSkipButtonElevation(player);
    }
    return null;
  }

  const directParent = button.parentElement;
  if (
    button.getAttribute(SKIP_VISIBLE_ATTR) === 'true' &&
    (!directParent || directParent === player || directParent.getAttribute(SKIP_BRANCH_ATTR) === 'true')
  ) {
    return button;
  }

  clearSkipButtonElevation(player);
  button.setAttribute(SKIP_VISIBLE_ATTR, 'true');
  try {
    if (getComputedStyle(button).position === 'static') {
      button.setAttribute(SKIP_STATIC_ATTR, 'true');
    }
  } catch { /* non-critical */ }

  let parent = button.parentElement;
  while (parent && parent !== player) {
    parent.setAttribute(SKIP_BRANCH_ATTR, 'true');
    try {
      const style = getComputedStyle(parent);
      if (style.position === 'static') {
        const display = parent.parentElement ? getComputedStyle(parent.parentElement).display : '';
        if (!display.includes('flex') && !display.includes('grid')) {
          parent.setAttribute(SKIP_STATIC_ATTR, 'true');
        }
      }
    } catch { /* non-critical */ }
    parent = parent.parentElement;
  }

  return button;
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
  dimOpacity?: number;
  /** Keep Skip button elevated above the curtain (Manual Mode). Defaults to true when omitted. */
  revealSkipButton?: boolean;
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
    clearSkipButtonElevation(player);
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
      const revealSkip = options.revealSkipButton !== false;
      ensureDimStyle();
      syncDimOpacityVar(options.dimOpacity);
      applyDimClass(player, revealSkip);
      if (revealSkip) {
        syncSkipButtonVisibility(player);
      } else {
        clearSkipButtonElevation(player);
      }
    }
    return;
  }

  // adActive === false
  if (!effectsSessionActive) {
    clearSkipButtonElevation(player);
    removeDimClass(player);
    return;
  }

  // Hold mute + opaque dimming across inter-ad transition gaps until last ad ends
  activePlayer = player;
  activeOptions = options;
  clearSkipButtonElevation(player);

  if (options.muteAds) {
    enforceMute(player);
  }
  if (options.dimAds) {
    ensureDimStyle();
    syncDimOpacityVar(options.dimOpacity);
    applyDimClass(player, options.revealSkipButton !== false);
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
  clearSkipButtonElevation(targetPlayer);
  removeDimClass(targetPlayer);
  if (targetPlayer && activePlayer && targetPlayer !== activePlayer) {
    clearSkipButtonElevation(activePlayer);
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
  lastAppliedAlpha = null;
}
