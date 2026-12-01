/**
 * Unit tests for player observer coalescing, zero-thrashing evaluation,
 * and mode-independent ad effects (Auto-Mute & Dimming).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  startPlayerObserver,
  updatePlayerObserverConfig,
  stopAutoSkip,
} from '../../src/content/observer';
import {
  resetAdEffectsState,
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
    expect(player.classList.contains('ski-ad-dim')).toBe(false);

    await flushMicrotasksAndFrame();

    expect(video.muted).toBe(true);
    expect(player.classList.contains('ski-ad-dim')).toBe(true);
    // Zero layout/computed-style calls during ad-state evaluation
    expect(getComputedSpy).not.toHaveBeenCalled();

    // Removing ad-showing holds mute & dimming across inter-ad gap, then restores after grace expires
    player.classList.remove('ad-showing', 'ad-interrupting');
    await flushMicrotasksAndFrame();
    expect(video.muted).toBe(true);
    expect(player.classList.contains('ski-ad-dim')).toBe(true);

    vi.advanceTimersByTime(DEFAULT_CONSECUTIVE_HOLD_MS);
    expect(video.muted).toBe(false);
    expect(player.classList.contains('ski-ad-dim')).toBe(false);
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
    expect(player.classList.contains('ski-ad-dim')).toBe(true);

    updatePlayerObserverConfig({
      autoSkip: false,
      effects: { enabled: false, muteAds: true, dimAds: true },
    });

    expect(video.muted).toBe(false);
    expect(player.classList.contains('ski-ad-dim')).toBe(false);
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
    expect(player.classList.contains('ski-ad-dim')).toBe(true);

    // Transition gap between Ad 1 and Ad 2 (1.5s)
    player.classList.remove('ad-showing');
    await flushMicrotasksAndFrame();
    vi.advanceTimersByTime(1500);
    expect(video.muted).toBe(true);
    expect(player.classList.contains('ski-ad-dim')).toBe(true);

    // Ad 2 starts
    badge.textContent = 'Ad 2 of 2';
    player.classList.add('ad-showing');
    await flushMicrotasksAndFrame();
    expect(video.muted).toBe(true);
    expect(player.classList.contains('ski-ad-dim')).toBe(true);

    // Last ad finishes -> restored after final-ad grace hold
    player.classList.remove('ad-showing');
    badge.remove();
    await flushMicrotasksAndFrame();
    expect(video.muted).toBe(true);
    expect(player.classList.contains('ski-ad-dim')).toBe(true);

    vi.advanceTimersByTime(FINAL_AD_HOLD_MS);
    expect(video.muted).toBe(false);
    expect(player.classList.contains('ski-ad-dim')).toBe(false);
  });
});

