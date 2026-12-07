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
  DIM_OPACITY_VAR,
  MANUAL_DIM_ATTR,
  CURTAIN_ATTR,
  CURTAIN_BRAND_ATTR,
  CURTAIN_AVATAR_ATTR,
  CURTAIN_AVATAR_SOURCE_ATTR,
  CURTAIN_MONOGRAM_ATTR,
  CURTAIN_IMG_ATTR,
  CURTAIN_TITLE_ATTR,
  CURTAIN_CHANNEL_ATTR,
  CURTAIN_CENTER_ATTR,
  CURTAIN_CENTER_KIND_ATTR,
  CURTAIN_CENTER_TEXT_ATTR,
  CURTAIN_FOOTER_ATTR,
  CURTAIN_LOGO_ATTR,
  CURTAIN_NEXT_TITLE_ATTR,
  SKIP_VISIBLE_ATTR,
  SKIP_BRANCH_ATTR,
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

  it('injects solid black opaque container curtain CSS by default and supports custom dimOpacity', () => {
    const { player } = createPlayer(false);

    player.classList.add('ad-showing');
    syncAdEffects(player, true, { enabled: true, muteAds: false, dimAds: true });

    expect(player.classList.contains(DIM_CLASS)).toBe(true);
    const styleEl = document.getElementById(DIM_STYLE_ID);
    expect(styleEl).not.toBeNull();
    const css = styleEl?.textContent ?? '';
    expect(css).toContain(`.${DIM_CLASS}::after`);
    expect(css).toContain(`background:rgba(0,0,0,var(${DIM_OPACITY_VAR},1))`);
    expect(document.documentElement.style.getPropertyValue(DIM_OPACITY_VAR)).toBe('1');
    expect(css).toContain('z-index:2147483645');
    expect(css).toContain('.ytp-ad-skip-button-modern');
    expect(css).toContain('z-index:2147483647!important');

    // Custom opacity updates CSS variable live
    syncAdEffects(player, true, { enabled: true, muteAds: false, dimAds: true, dimOpacity: 65 });
    expect(document.documentElement.style.getPropertyValue(DIM_OPACITY_VAR)).toBe('0.65');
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

  it('elevates a ready Skip button and its ancestor branch above the solid black curtain while clearing on ad end', () => {
    const { player } = createPlayer(false);
    player.classList.add('ad-showing');

    const adModule = document.createElement('div');
    adModule.className = 'ytp-ad-module';
    const overlay = document.createElement('div');
    overlay.className = 'ytp-ad-player-overlay';
    const cta = document.createElement('div');
    cta.className = 'ytp-ad-cta';
    cta.textContent = 'Visit advertiser';
    const slot = document.createElement('div');
    slot.className = 'x123-obfuscated-slot';
    const skipBtn = document.createElement('button');
    skipBtn.className = 'x999-obfuscated-skip';
    skipBtn.textContent = 'Skip';
    skipBtn.style.display = 'block';

    slot.appendChild(skipBtn);
    overlay.appendChild(cta);
    overlay.appendChild(slot);
    adModule.appendChild(overlay);
    player.appendChild(adModule);

    syncAdEffects(player, true, { enabled: true, muteAds: false, dimAds: true, dimOpacity: 100 });

    expect(skipBtn.getAttribute(SKIP_VISIBLE_ATTR)).toBe('true');
    expect(slot.getAttribute(SKIP_BRANCH_ATTR)).toBe('true');
    expect(overlay.getAttribute(SKIP_BRANCH_ATTR)).toBe('true');
    expect(adModule.getAttribute(SKIP_BRANCH_ATTR)).toBe('true');
    expect(cta.hasAttribute(SKIP_BRANCH_ATTR)).toBe(false);
    expect(player.hasAttribute(SKIP_BRANCH_ATTR)).toBe(false);

    // Turning dimAds off removes elevation attributes immediately
    syncAdEffects(player, true, { enabled: true, muteAds: false, dimAds: false });
    expect(skipBtn.hasAttribute(SKIP_VISIBLE_ATTR)).toBe(false);
    expect(adModule.hasAttribute(SKIP_BRANCH_ATTR)).toBe(false);
  });

  it('keeps clean-player multi-ad pod dimmed with transparent overlay wrappers across Ad 1 -> Ad 2', () => {
    const { player } = createPlayer(false);
    player.classList.add('ad-showing');

    const badge = document.createElement('div');
    badge.className = 'ytp-ad-badge__text--clean-player';
    badge.textContent = '1 of 2';
    player.appendChild(badge);

    syncAdEffects(player, true, { enabled: true, muteAds: true, dimAds: true, dimOpacity: 100 });
    const css = document.getElementById(DIM_STYLE_ID)?.textContent ?? '';
    expect(css).toContain('background-color:#000!important');
    expect(css).toContain('background:transparent!important');

    // Dropping ad-showing holds curtain for MULTI_AD_HOLD_MS (2500ms) across Ad 1 -> Ad 2 gap
    player.classList.remove('ad-showing');
    syncAdEffects(player, false, { enabled: true, muteAds: true, dimAds: true, dimOpacity: 100 });
    vi.advanceTimersByTime(DEFAULT_CONSECUTIVE_HOLD_MS + 400);
    expect(player.classList.contains(DIM_CLASS)).toBe(true);
  });

  it('keeps physical blackout curtain locked and elevates nothing when revealSkipButton is false (Auto-Skip Mode)', () => {
    const { player } = createPlayer(false);
    player.classList.add('ad-showing');

    const skipBtn = document.createElement('button');
    skipBtn.className = 'ytp-skip-ad-button';
    skipBtn.textContent = 'Skip';
    skipBtn.style.display = 'block';
    player.appendChild(skipBtn);

    syncAdEffects(player, true, {
      enabled: true,
      muteAds: true,
      dimAds: true,
      dimOpacity: 100,
      revealSkipButton: false,
    });

    expect(player.classList.contains(DIM_CLASS)).toBe(true);
    expect(player.hasAttribute(MANUAL_DIM_ATTR)).toBe(false);
    expect(skipBtn.hasAttribute(SKIP_VISIBLE_ATTR)).toBe(false);
    const curtain = player.querySelector(`[${CURTAIN_ATTR}="true"]`);
    expect(curtain).not.toBeNull();
    expect(player.lastElementChild).toBe(curtain);

    clearAdEffects(player);
    expect(player.querySelector(`[${CURTAIN_ATTR}="true"]`)).toBeNull();
  });

  it('keeps interstitial ad wrappers transparent and elevates Skip button branch in Manual Mode', () => {
    const { player } = createPlayer(false);
    player.classList.add('ad-showing');

    const interstitial = document.createElement('div');
    interstitial.className = 'ytp-ad-action-interstitial';
    const card = document.createElement('div');
    card.className = 'ytp-ad-action-interstitial-background-container';
    card.textContent = 'advertiser.example';
    const skipBtn = document.createElement('button');
    skipBtn.className = 'ytp-skip-ad-button';
    skipBtn.textContent = 'Skip';
    skipBtn.style.display = 'block';

    interstitial.appendChild(card);
    interstitial.appendChild(skipBtn);
    player.appendChild(interstitial);

    syncAdEffects(player, true, {
      enabled: true,
      muteAds: true,
      dimAds: true,
      dimOpacity: 100,
      revealSkipButton: true,
    });

    const css = document.getElementById(DIM_STYLE_ID)?.textContent ?? '';
    expect(css).toContain('.ytp-ad-action-interstitial');
    expect(player.getAttribute(MANUAL_DIM_ATTR)).toBe('true');
    expect(skipBtn.getAttribute(SKIP_VISIBLE_ATTR)).toBe('true');
    expect(interstitial.getAttribute(SKIP_BRANCH_ATTR)).toBe('true');
  });

  it('renders top-left circular channel profile + title/channel and bottom-left Ski logo + next playlist video cleanly', () => {
    const { player } = createPlayer(false);
    player.classList.add('ad-showing');

    // Without channel/video metadata and without playlist: top-left hidden, bottom-left shows ONLY Ski logo SVG
    syncAdEffects(player, true, {
      enabled: true,
      muteAds: false,
      dimAds: true,
      dimOpacity: 100,
    });

    const brand = player.querySelector<HTMLElement>(`[${CURTAIN_BRAND_ATTR}="true"]`)!;
    const badge = brand.querySelector<HTMLElement>(`[${CURTAIN_AVATAR_ATTR}="true"]`)!;
    const monogram = badge.querySelector<HTMLElement>(`[${CURTAIN_MONOGRAM_ATTR}="true"]`)!;
    const img = badge.querySelector<HTMLImageElement>(`[${CURTAIN_IMG_ATTR}="true"]`)!;
    const titleEl = brand.querySelector<HTMLElement>(`[${CURTAIN_TITLE_ATTR}="true"]`)!;
    const channelEl = brand.querySelector<HTMLElement>(`[${CURTAIN_CHANNEL_ATTR}="true"]`)!;

    const footer = player.querySelector<HTMLElement>(`[${CURTAIN_FOOTER_ATTR}="true"]`)!;
    const skiLogo = footer.querySelector<HTMLElement>(`[${CURTAIN_LOGO_ATTR}="true"]`)!;
    const nextTitleEl = footer.querySelector<HTMLElement>(`[${CURTAIN_NEXT_TITLE_ATTR}="true"]`)!;

    expect(brand.style.display).toBe('none');
    expect(badge.querySelector('svg')).toBeNull();
    expect(skiLogo.querySelector('svg')).not.toBeNull();
    expect(nextTitleEl.style.display).toBe('none');

    // With channel profile, video title, channel name, and next playlist item
    syncAdEffects(player, true, {
      enabled: true,
      muteAds: false,
      dimAds: true,
      dimOpacity: 100,
      channelAvatarUrl: 'https://yt3.ggpht.com/creator-avatar=s88',
      channelName: 'Veritasium',
      videoTitle: 'The Simplest Math Problem No One Can Solve',
      nextPlaylistTitle: 'Why No One Has Measured The Speed Of Light',
    });

    expect(brand.style.display).toBe('flex');
    expect(img.getAttribute('src')).toBe('https://yt3.ggpht.com/creator-avatar=s88');
    expect(titleEl.textContent).toBe('The Simplest Math Problem No One Can Solve');
    expect(channelEl.textContent).toBe('Veritasium');
    expect(nextTitleEl.textContent).toBe('Why No One Has Measured The Speed Of Light');
    expect(nextTitleEl.style.display).toBe('block');

    Object.defineProperty(img, 'naturalWidth', { value: 88, configurable: true });
    img.dispatchEvent(new Event('load'));
    expect(img.style.display).toBe('block');
    expect(monogram.style.display).toBe('none');
    expect(badge.getAttribute(CURTAIN_AVATAR_SOURCE_ATTR)).toBe('channel');

    // Broken image keeps top-left circular monogram + title/channel without putting Ski logo in top-left
    img.dispatchEvent(new Event('error'));
    expect(img.style.display).toBe('none');
    expect(monogram.style.display).toBe('block');
    expect(monogram.textContent).toBe('V');
    expect(badge.getAttribute(CURTAIN_AVATAR_SOURCE_ATTR)).toBe('monogram');
    expect(titleEl.textContent).toBe('The Simplest Math Problem No One Can Solve');
    expect(channelEl.textContent).toBe('Veritasium');
  });

  it('locks a single centered fact per ad pod across consecutive ads (Ad 1 -> gap -> Ad 2) without flipping', () => {
    const { player } = createPlayer(false);
    const pool = [
      {
        text: 'Honey never spoils when sealed properly inside clean glass jars.',
        kind: 'fact' as const,
        source: 'offline' as const,
      },
      {
        text: 'Galileo studied Jupiter moons closely through early hand-ground glass telescope lenses.',
        kind: 'fact' as const,
        source: 'video-ai' as const,
      },
    ];
    const firstEntry = pool[0]!;
    const secondEntry = pool[1]!;
    let drawCount = 0;
    const resolveCurtainEntry = () => {
      const next = pool[drawCount % pool.length]!;
      drawCount += 1;
      return next;
    };

    // Pod 1, Ad 1 starts -> draws offline fact #1
    player.classList.add('ad-showing');
    syncAdEffects(player, true, {
      enabled: true,
      muteAds: false,
      dimAds: true,
      dimOpacity: 100,
      curtainIntermissionEnabled: true,
      resolveCurtainEntry,
    });

    const center = player.querySelector<HTMLElement>(`[${CURTAIN_CENTER_ATTR}="true"]`)!;
    const kindEl = center.querySelector<HTMLElement>(`[${CURTAIN_CENTER_KIND_ATTR}="true"]`)!;
    const textEl = center.querySelector<HTMLElement>(`[${CURTAIN_CENTER_TEXT_ATTR}="true"]`)!;
    const css = document.getElementById(DIM_STYLE_ID)?.textContent ?? '';
    expect(css).toContain('Big Shoulders Display');
    expect(css).toContain('text-align:left!important');
    expect(css).toContain('align-items:flex-start!important');
    expect(drawCount).toBe(1);
    expect(center.style.display).toBe('flex');
    expect(kindEl.textContent).toBe('Did You Know');
    expect(textEl.textContent).toBe(firstEntry.text);

    // Inter-ad gap (still inside Pod 1) -> keeps exact same fact
    player.classList.remove('ad-showing');
    syncAdEffects(player, false, {
      enabled: true,
      muteAds: false,
      dimAds: true,
      dimOpacity: 100,
      curtainIntermissionEnabled: true,
      resolveCurtainEntry,
    });
    expect(drawCount).toBe(1);
    expect(textEl.textContent).toBe(firstEntry.text);

    // Pod 1, Ad 2 starts immediately inside hold window -> STILL keeps the exact same opening fact
    player.classList.add('ad-showing');
    syncAdEffects(player, true, {
      enabled: true,
      muteAds: false,
      dimAds: true,
      dimOpacity: 100,
      curtainIntermissionEnabled: true,
      resolveCurtainEntry,
    });
    expect(drawCount).toBe(1);
    expect(kindEl.textContent).toBe('Did You Know');
    expect(textEl.textContent).toBe(firstEntry.text);

    // Entire Pod 1 ends -> hold expires -> curtain cleared
    player.classList.remove('ad-showing');
    syncAdEffects(player, false, {
      enabled: true,
      muteAds: false,
      dimAds: true,
      dimOpacity: 100,
      curtainIntermissionEnabled: true,
      resolveCurtainEntry,
    });
    vi.advanceTimersByTime(DEFAULT_CONSECUTIVE_HOLD_MS + 50);
    expect(player.querySelector(`[${CURTAIN_ATTR}="true"]`)).toBeNull();

    // Pod 2 starts later -> draws standby Video Fact #2 and holds it across consecutive mid-roll ads
    player.classList.add('ad-showing');
    syncAdEffects(player, true, {
      enabled: true,
      muteAds: false,
      dimAds: true,
      dimOpacity: 100,
      curtainIntermissionEnabled: true,
      resolveCurtainEntry,
    });
    const centerPod2 = player.querySelector<HTMLElement>(`[${CURTAIN_CENTER_ATTR}="true"]`)!;
    expect(drawCount).toBe(2);
    expect(centerPod2.querySelector(`[${CURTAIN_CENTER_KIND_ATTR}="true"]`)?.textContent).toBe('Video Fact');
    expect(centerPod2.querySelector(`[${CURTAIN_CENTER_TEXT_ATTR}="true"]`)?.textContent).toBe(secondEntry.text);

    syncAdEffects(player, true, {
      enabled: true,
      muteAds: false,
      dimAds: true,
      dimOpacity: 100,
      curtainIntermissionEnabled: true,
      resolveCurtainEntry,
    });
    expect(drawCount).toBe(2);
    expect(centerPod2.querySelector(`[${CURTAIN_CENTER_TEXT_ATTR}="true"]`)?.textContent).toBe(secondEntry.text);
  });
});
