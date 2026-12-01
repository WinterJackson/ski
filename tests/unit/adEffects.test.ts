/**
 * Unit tests for Auto-Mute & Opaque Player Container Dimming (adEffects).
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import {
  syncAdEffects,
  clearAdEffects,
  resetAdEffectsState,
  DIM_CLASS,
  DIM_STYLE_ID,
  DEFAULT_CONSECUTIVE_HOLD_MS,
  MULTI_AD_HOLD_MS,
  FINAL_AD_HOLD_MS,
} from '../../src/content/adEffects';

function createPlayer(initialMuted = false): { player: HTMLElement; video: HTMLVideoElement } {
  const player = document.createElement('div');
  player.id = 'movie_player';
  player.className = 'html5-video-player';
  const video = document.createElement('video');
  video.muted = initialMuted;
  player.appendChild(video);
  document.body.appendChild(player);
  return { player, video };
}

function addAdBadge(player: HTMLElement, text: string): HTMLElement {
  let badge = player.querySelector<HTMLElement>('.ytp-ad-simple-ad-badge');
  if (!badge) {
    badge = document.createElement('div');
    badge.className = 'ytp-ad-simple-ad-badge';
    player.appendChild(badge);
  }
  badge.textContent = text;
  return badge;
}

describe('adEffects', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    resetAdEffectsState();
    vi.useFakeTimers();
  });

  afterEach(() => {
    clearAdEffects();
    resetAdEffectsState();
    vi.useRealTimers();
  });

  it('mutes an unmuted video during an ad and unmutes after hold expires', () => {
    const { player, video } = createPlayer(false);

    player.classList.add('ad-showing');
    syncAdEffects(player, true, { enabled: true, muteAds: true, dimAds: false });
    expect(video.muted).toBe(true);

    player.classList.remove('ad-showing');
    syncAdEffects(player, false, { enabled: true, muteAds: true, dimAds: false });
    // Still held during grace window so brief flickers never blast audio
    expect(video.muted).toBe(true);

    vi.advanceTimersByTime(DEFAULT_CONSECUTIVE_HOLD_MS);
    expect(video.muted).toBe(false);
  });

  it('keeps video muted after ad if user had already muted before the ad', () => {
    const { player, video } = createPlayer(true);

    player.classList.add('ad-showing');
    syncAdEffects(player, true, { enabled: true, muteAds: true, dimAds: false });
    expect(video.muted).toBe(true);

    player.classList.remove('ad-showing');
    syncAdEffects(player, false, { enabled: true, muteAds: true, dimAds: false });
    vi.advanceTimersByTime(DEFAULT_CONSECUTIVE_HOLD_MS);
    expect(video.muted).toBe(true);
  });

  it('keeps audio muted and player opaquely dimmed continuously across consecutive ads until the last ad finishes', () => {
    const { player, video } = createPlayer(false);

    // Ad 1 of 2 starts
    player.classList.add('ad-showing');
    const badge = addAdBadge(player, 'Ad 1 of 2');
    syncAdEffects(player, true, { enabled: true, muteAds: true, dimAds: true });
    expect(video.muted).toBe(true);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);

    // Transition gap between Ad 1 and Ad 2 (e.g. 1500ms while Ad 2 stream loads)
    player.classList.remove('ad-showing');
    syncAdEffects(player, false, { enabled: true, muteAds: true, dimAds: true });
    vi.advanceTimersByTime(1500);
    // Must remain muted and opaquely dimmed throughout the entire gap
    expect(video.muted).toBe(true);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);

    // Ad 2 of 2 starts; even if YouTube transiently resets video.muted=false, Ski re-mutes it
    video.muted = false;
    player.classList.add('ad-showing');
    badge.textContent = 'Ad 2 of 2';
    syncAdEffects(player, true, { enabled: true, muteAds: true, dimAds: true });
    expect(video.muted).toBe(true);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);

    // Advancing past the original Ad 1 timer window must NOT prematurely restore during Ad 2
    vi.advanceTimersByTime(MULTI_AD_HOLD_MS);
    expect(video.muted).toBe(true);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);

    // Last ad (2 of 2) finishes -> restores after final-ad hold expires
    player.classList.remove('ad-showing');
    badge.remove();
    syncAdEffects(player, false, { enabled: true, muteAds: true, dimAds: true });
    expect(video.muted).toBe(true);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);

    vi.advanceTimersByTime(FINAL_AD_HOLD_MS);
    expect(video.muted).toBe(false);
    expect(player.classList.contains(DIM_CLASS)).toBe(false);
  });

  it('injects opaque container blackout curtain CSS while keeping Skip button above the curtain', () => {
    const { player } = createPlayer(false);

    player.classList.add('ad-showing');
    syncAdEffects(player, true, { enabled: true, muteAds: false, dimAds: true });

    expect(player.classList.contains(DIM_CLASS)).toBe(true);
    const styleEl = document.getElementById(DIM_STYLE_ID);
    expect(styleEl).not.toBeNull();
    const css = styleEl?.textContent ?? '';
    expect(css).toContain('.ski-ad-dim::after');
    expect(css).toContain('rgba(0,0,0,0.95)');
    expect(css).toContain('z-index:2147483645');
    expect(css).toContain('.ytp-ad-skip-button-modern');
    expect(css).toContain('z-index:2147483647!important');
  });

  it('restores audio and removes dimming immediately (0ms) when disabled mid-ad or via clearAdEffects', () => {
    const { player, video } = createPlayer(false);

    player.classList.add('ad-showing');
    syncAdEffects(player, true, { enabled: true, muteAds: true, dimAds: true });
    expect(video.muted).toBe(true);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);

    // Disable extension mid-ad
    syncAdEffects(player, true, { enabled: false, muteAds: true, dimAds: true });
    expect(video.muted).toBe(false);
    expect(player.classList.contains(DIM_CLASS)).toBe(false);

    // Also verify immediate cleanup during inter-ad hold gap
    syncAdEffects(player, true, { enabled: true, muteAds: true, dimAds: true });
    player.classList.remove('ad-showing');
    syncAdEffects(player, false, { enabled: true, muteAds: true, dimAds: true });
    expect(video.muted).toBe(true);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);

    clearAdEffects(player);
    expect(video.muted).toBe(false);
    expect(player.classList.contains(DIM_CLASS)).toBe(false);
  });

  it('handles toggling muteAds or dimAds off independently mid-ad', () => {
    const { player, video } = createPlayer(false);

    player.classList.add('ad-showing');
    syncAdEffects(player, true, { enabled: true, muteAds: true, dimAds: true });
    expect(video.muted).toBe(true);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);

    // Turn muteAds off while dimAds stays on
    syncAdEffects(player, true, { enabled: true, muteAds: false, dimAds: true });
    expect(video.muted).toBe(false);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);

    // Turn dimAds off too
    syncAdEffects(player, true, { enabled: true, muteAds: false, dimAds: false });
    expect(video.muted).toBe(false);
    expect(player.classList.contains(DIM_CLASS)).toBe(false);
  });
});
