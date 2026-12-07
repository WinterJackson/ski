/**
 * Unit tests for player observer coalescing, zero-thrashing evaluation,
 * and mode-independent ad effects (Auto-Mute & Dimming).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  startPlayerObserver,
  updatePlayerObserverConfig,
  stopAutoSkip,
  onYouTubeNavigate,
  AUTO_SKIP_MIN_DELAY_MS,
  AUTO_SKIP_MAX_DELAY_MS,
} from '../../src/content/observer';
import {
  resetAdEffectsState,
  DIM_CLASS,
  CURTAIN_ATTR,
  MANUAL_DIM_ATTR,
  SKIP_VISIBLE_ATTR,
  SKIP_BRANCH_ATTR,
  DEFAULT_CONSECUTIVE_HOLD_MS,
  FINAL_AD_HOLD_MS,
} from '../../src/content/adEffects';

function createPlayer(initialMuted = false): { player: HTMLElement; video: HTMLVideoElement } {
  const player = document.createElement('div');
  player.id = 'movie_player';
  player.className = 'html5-video-player playing-mode';
  const video = document.createElement('video');
  video.muted = initialMuted;
  player.appendChild(video);
  document.body.appendChild(player);
  return { player, video };
}

async function flushMicrotasksAndFrame(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  vi.advanceTimersByTime(20);
  await Promise.resolve();
}

describe('observer', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    resetAdEffectsState();
    vi.useFakeTimers();
  });

  afterEach(() => {
    stopAutoSkip();
    resetAdEffectsState();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('coalesces rapid player class mutations into a single frame evaluation', async () => {
    const { player, video } = createPlayer(false);
    const getComputedSpy = vi.spyOn(window, 'getComputedStyle');

    startPlayerObserver({
      autoSkip: false,
      effects: { enabled: true, muteAds: true, dimAds: true },
    });

    // Rapid startup class churn
    player.classList.add('ytp-autohide');
    player.classList.remove('ytp-autohide');
    player.classList.add('ad-showing');
    player.classList.add('ad-interrupting');

    // Before rAF fires, synchronous mutation batch must not have muted or dimmed yet
    expect(video.muted).toBe(false);
    expect(player.classList.contains(DIM_CLASS)).toBe(false);

    await flushMicrotasksAndFrame();

    expect(video.muted).toBe(true);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);
    // Zero layout/computed-style calls during ad-state evaluation
    expect(getComputedSpy).not.toHaveBeenCalled();

    // Removing ad-showing holds mute & dimming across inter-ad gap, then restores after grace expires
    player.classList.remove('ad-showing', 'ad-interrupting');
    await flushMicrotasksAndFrame();
    expect(video.muted).toBe(true);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);

    vi.advanceTimersByTime(DEFAULT_CONSECUTIVE_HOLD_MS);
    expect(video.muted).toBe(false);
    expect(player.classList.contains(DIM_CLASS)).toBe(false);
  });

  it('does not trigger auto-skip when autoSkip is false', async () => {
    const { player } = createPlayer(false);
    const onSkip = vi.fn();

    const skipBtn = document.createElement('button');
    skipBtn.className = 'ytp-ad-skip-button-modern';
    skipBtn.textContent = 'Skip';
    skipBtn.style.display = 'block';
    player.appendChild(skipBtn);

    startPlayerObserver({
      autoSkip: false,
      effects: { enabled: true, muteAds: true, dimAds: false },
      onSkip,
    });

    player.classList.add('ad-showing');
    await flushMicrotasksAndFrame();
    vi.advanceTimersByTime(1000);

    expect(onSkip).not.toHaveBeenCalled();
  });

  it('restores audio and dimming when disabled mid-ad via updatePlayerObserverConfig', async () => {
    const { player, video } = createPlayer(false);
    player.classList.add('ad-showing');

    startPlayerObserver({
      autoSkip: false,
      effects: { enabled: true, muteAds: true, dimAds: true },
    });

    expect(video.muted).toBe(true);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);

    updatePlayerObserverConfig({
      autoSkip: false,
      effects: { enabled: false, muteAds: true, dimAds: true },
    });

    expect(video.muted).toBe(false);
    expect(player.classList.contains(DIM_CLASS)).toBe(false);
  });

  it('keeps player muted and dimmed across consecutive ads via MutationObserver until last ad finishes', async () => {
    const { player, video } = createPlayer(false);

    const badge = document.createElement('div');
    badge.className = 'ytp-ad-simple-ad-badge';
    badge.textContent = 'Ad 1 of 2';
    player.appendChild(badge);

    startPlayerObserver({
      autoSkip: false,
      effects: { enabled: true, muteAds: true, dimAds: true },
    });

    // Ad 1 starts
    player.classList.add('ad-showing');
    await flushMicrotasksAndFrame();
    expect(video.muted).toBe(true);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);

    // Transition gap between Ad 1 and Ad 2 (1.5s)
    player.classList.remove('ad-showing');
    await flushMicrotasksAndFrame();
    vi.advanceTimersByTime(1500);
    expect(video.muted).toBe(true);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);

    // Ad 2 starts
    badge.textContent = 'Ad 2 of 2';
    player.classList.add('ad-showing');
    await flushMicrotasksAndFrame();
    expect(video.muted).toBe(true);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);

    // Last ad finishes -> restored after final-ad grace hold
    player.classList.remove('ad-showing');
    badge.remove();
    await flushMicrotasksAndFrame();
    expect(video.muted).toBe(true);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);

    vi.advanceTimersByTime(FINAL_AD_HOLD_MS);
    expect(video.muted).toBe(false);
    expect(player.classList.contains(DIM_CLASS)).toBe(false);
  });

  it('handles desktop, mobile (state-navigateend), and TV (hashchange) navigation with dedup', () => {
    const onNav = vi.fn();
    const unsub = onYouTubeNavigate(onNav);

    document.dispatchEvent(new Event('state-navigateend'));
    // Burst popstate within 80ms is deduplicated
    window.dispatchEvent(new Event('popstate'));
    expect(onNav).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(100);
    window.dispatchEvent(new Event('hashchange'));
    expect(onNav).toHaveBeenCalledTimes(2);

    unsub();
  });

  it('reveals delayed Skip button above black curtain in Manual Mode without auto-clicking it', async () => {
    const { player } = createPlayer(false);
    const onSkip = vi.fn();

    const adModule = document.createElement('div');
    adModule.className = 'ytp-ad-module';
    const skipBtn = document.createElement('button');
    skipBtn.className = 'ytp-ad-skip-button-modern';
    skipBtn.textContent = '5';
    skipBtn.style.display = 'none';
    adModule.appendChild(skipBtn);
    player.appendChild(adModule);

    startPlayerObserver({
      autoSkip: false,
      effects: { enabled: true, muteAds: true, dimAds: true, dimOpacity: 100 },
      onSkip,
    });

    // Ad starts in countdown state -> blacked out, Skip button still hidden
    player.classList.add('ad-showing');
    await flushMicrotasksAndFrame();
    expect(player.classList.contains(DIM_CLASS)).toBe(true);
    expect(skipBtn.hasAttribute(SKIP_VISIBLE_ATTR)).toBe(false);

    // Countdown finishes and Skip button becomes visible inside .ytp-ad-module
    skipBtn.textContent = 'Skip';
    skipBtn.style.display = 'block';
    await flushMicrotasksAndFrame();

    expect(skipBtn.getAttribute(SKIP_VISIBLE_ATTR)).toBe('true');
    expect(adModule.getAttribute(SKIP_BRANCH_ATTR)).toBe('true');
    // Must never auto-click in Manual Mode
    expect(onSkip).not.toHaveBeenCalled();

    // Ad ends -> attributes & blackout clean up after hold expires
    player.classList.remove('ad-showing');
    await flushMicrotasksAndFrame();
    vi.advanceTimersByTime(DEFAULT_CONSECUTIVE_HOLD_MS);
    expect(skipBtn.hasAttribute(SKIP_VISIBLE_ATTR)).toBe(false);
    expect(adModule.hasAttribute(SKIP_BRANCH_ATTR)).toBe(false);
    expect(player.classList.contains(DIM_CLASS)).toBe(false);
  });

  it('re-applies dim class immediately if YouTube overwrites player.className mid-ad', async () => {
    const { player } = createPlayer(false);
    player.classList.add('ad-showing');

    startPlayerObserver({
      autoSkip: false,
      effects: { enabled: true, muteAds: true, dimAds: true, dimOpacity: 100 },
    });
    expect(player.classList.contains(DIM_CLASS)).toBe(true);

    // Simulate YouTube overwriting className directly during an ad pod transition
    player.className = 'html5-video-player ad-showing';
    expect(player.classList.contains(DIM_CLASS)).toBe(false);

    await flushMicrotasksAndFrame();
    expect(player.classList.contains(DIM_CLASS)).toBe(true);
  });

  it('keeps physical blackout curtain solid without elevating ad UI during Auto-Skip consecutive ads (with human jitter)', async () => {
    const { player } = createPlayer(false);
    const onSkip = vi.fn();

    const badge = document.createElement('div');
    badge.className = 'ytp-ad-badge__text--clean-player';
    badge.textContent = '1 of 2';
    player.appendChild(badge);

    const adModule = document.createElement('div');
    adModule.className = 'ytp-ad-module';
    const skipBtn = document.createElement('button');
    skipBtn.className = 'ytp-skip-ad-button';
    skipBtn.textContent = 'Skip';
    skipBtn.style.display = 'block';
    adModule.appendChild(skipBtn);
    player.appendChild(adModule);

    player.classList.add('ad-showing');
    startPlayerObserver({
      autoSkip: true,
      effects: { enabled: true, muteAds: true, dimAds: true, dimOpacity: 100 },
      onSkip,
    });

    await flushMicrotasksAndFrame();
    // Blackout locks at 0ms while Auto-Skip waits a human-paced delay (>= AUTO_SKIP_MIN_DELAY_MS)
    expect(onSkip).not.toHaveBeenCalled();
    expect(AUTO_SKIP_MIN_DELAY_MS).toBeGreaterThanOrEqual(150);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);

    vi.advanceTimersByTime(AUTO_SKIP_MAX_DELAY_MS + 10);
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);
    expect(player.hasAttribute(MANUAL_DIM_ATTR)).toBe(false);
    expect(skipBtn.hasAttribute(SKIP_VISIBLE_ATTR)).toBe(false);
    expect(player.querySelector(`[${CURTAIN_ATTR}="true"]`)).not.toBeNull();

    // Even when Ad 1 removes its skip button and Ad 2 begins after a brief gap, curtain holds uninterrupted
    skipBtn.remove();
    player.classList.remove('ad-showing');
    await flushMicrotasksAndFrame();
    vi.advanceTimersByTime(1400);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);
    expect(player.querySelector(`[${CURTAIN_ATTR}="true"]`)).not.toBeNull();
  });
});

