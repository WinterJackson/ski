/**
 * Channel extraction helper for Creator Allowlisting and Blackout Curtain badge.
 * Resolves the active creator's canonical identifier (@handle / channel/UC...),
 * display name, and avatar image URL across Desktop YouTube, Mobile web
 * (m.youtube.com), and Shorts without issuing external network requests.
 */

import { normalizeChannelKey } from '../shared/settings';

export interface ActiveChannelInfo {
  key: string;
  name: string;
  avatarUrl: string | null;
}

const WATCH_TITLE_SELECTORS: readonly string[] = [
  'ytd-watch-metadata h1 yt-formatted-string',
  '#title h1 yt-formatted-string',
  'h1.ytd-watch-metadata yt-formatted-string',
  '#info-contents h1 yt-formatted-string',
  'h1.ytd-video-primary-info-renderer',
  'ytm-slim-video-metadata-section-renderer h2',
  '.slim-video-metadata-header-modern h2',
  'ytm-slim-video-information-renderer h2',
  'ytlr-video-title',
];

const SHORTS_TITLE_SELECTORS: readonly string[] = [
  'ytd-reel-video-renderer[is-active] h2.title',
  'ytd-reel-video-renderer[is-active] ytd-reel-player-header-renderer h2',
  'ytd-reel-video-renderer[is-active] .ytShortsVideoTitleViewModelHost',
];

const SHORTS_CHANNEL_SELECTORS: readonly string[] = [
  'ytd-reel-video-renderer[is-active] ytd-reel-player-header-renderer a[href]',
  'ytd-reel-video-renderer[is-active] #channel-name a[href]',
  'ytm-reel-player-header-renderer a[href]',
  'ytd-reel-player-header-renderer a[href]',
];

const WATCH_CHANNEL_SELECTORS: readonly string[] = [
  'ytd-watch-metadata ytd-video-owner-renderer ytd-channel-name a[href]',
  '#owner ytd-channel-name a[href]',
  '#upload-info ytd-channel-name a[href]',
  'ytm-slim-owner-renderer a[href]',
  '.slim-owner-channel-name a[href]',
];

const TEXT_FALLBACK_SELECTORS: readonly string[] = [
  'ytd-watch-metadata ytd-video-owner-renderer ytd-channel-name yt-formatted-string',
  '#owner ytd-channel-name yt-formatted-string',
  '#upload-info #channel-name a',
  'ytm-slim-owner-renderer .slim-owner-channel-name',
  'ytd-reel-video-renderer[is-active] ytd-reel-player-header-renderer #channel-name',
];

const SHORTS_AVATAR_SELECTORS: readonly string[] = [
  'ytd-reel-video-renderer[is-active] ytd-reel-player-header-renderer #avatar img',
  'ytd-reel-video-renderer[is-active] yt-img-shadow img',
  'ytm-reel-player-header-renderer img',
  'ytd-reel-player-header-renderer #avatar img',
];

const WATCH_AVATAR_SELECTORS: readonly string[] = [
  'ytd-watch-metadata ytd-video-owner-renderer #avatar img#img',
  'ytd-watch-metadata ytd-video-owner-renderer yt-img-shadow img',
  '#owner #avatar img#img',
  '#owner yt-img-shadow img',
  '#upload-info #avatar img',
  'ytm-slim-owner-renderer yt-img-shadow img',
  'ytm-slim-owner-renderer img.yt-core-image',
  'ytm-slim-owner-renderer #avatar img',
];

function isValidChannelCandidate(el: Element): boolean {
  if (
    el.closest(
      '.ytp-ad-module, .video-ads, [hidden], ytd-reel-video-renderer:not([is-active]), ytm-reel-video-renderer:not([is-active])',
    )
  ) {
    return false;
  }
  return true;
}

/**
 * Validate an extracted avatar `src` URL, filtering out empty strings,
 * relative non-image paths, and YouTube's 1x1 `data:image/gif` lazy placeholders.
 */
export function normalizeAvatarUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:')) return null;

  const candidate = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  if (!/^https?:\/\//i.test(candidate)) return null;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

function extractActiveAvatar(isShorts: boolean): string | null {
  const selectors = isShorts
    ? [...SHORTS_AVATAR_SELECTORS, ...WATCH_AVATAR_SELECTORS]
    : WATCH_AVATAR_SELECTORS;

  for (const selector of selectors) {
    const imgs = document.querySelectorAll<HTMLImageElement>(selector);
    for (const img of imgs) {
      if (!isValidChannelCandidate(img)) continue;
      const src = normalizeAvatarUrl(img.currentSrc || img.getAttribute('src'));
      if (src) return src;
    }
  }
  return null;
}

function fromLinkElement(el: Element, avatarUrl: string | null): ActiveChannelInfo | null {
  if (!isValidChannelCandidate(el)) return null;
  const href = el.getAttribute('href') ?? '';
  const text = (el.textContent ?? '').trim();

  // Only treat canonical channel routes or handle paths from href as authoritative keys
  const isChannelHref = /^\/(?:@|channel\/|c\/|user\/)/i.test(href) || /youtube\.com\/(?:@|channel\/|c\/|user\/)/i.test(href);
  const rawKey = isChannelHref ? href : text;
  const key = normalizeChannelKey(rawKey);
  if (!key) return null;

  return {
    key,
    name: text || key,
    avatarUrl,
  };
}

/**
 * Extract the active video's title from local page DOM (excluding ad modules and inactive Shorts).
 */
export function extractActiveVideoTitle(): string | null {
  const isShorts = typeof location !== 'undefined' && location.pathname.startsWith('/shorts');
  const selectors = isShorts
    ? [...SHORTS_TITLE_SELECTORS, ...WATCH_TITLE_SELECTORS]
    : WATCH_TITLE_SELECTORS;

  for (const selector of selectors) {
    const els = document.querySelectorAll(selector);
    for (const el of els) {
      if (!isValidChannelCandidate(el)) continue;
      const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (text) return text;
    }
  }

  const docTitle = typeof document !== 'undefined' ? document.title : '';
  if (docTitle) {
    const cleaned = docTitle
      .replace(/^\(\d+\)\s*/, '')
      .replace(/\s*-\s*YouTube$/i, '')
      .trim();
    if (cleaned && !/^(YouTube|Shorts)$/i.test(cleaned)) {
      return cleaned;
    }
  }

  return null;
}

/**
 * Extract the active video's creator channel info, or null if not on a watch/Shorts page
 * or owner metadata has not hydrated yet.
 */
export function extractActiveChannel(): ActiveChannelInfo | null {
  const isShorts = typeof location !== 'undefined' && location.pathname.startsWith('/shorts');
  const avatarUrl = extractActiveAvatar(isShorts);
  const selectors = isShorts
    ? [...SHORTS_CHANNEL_SELECTORS, ...WATCH_CHANNEL_SELECTORS]
    : WATCH_CHANNEL_SELECTORS;

  for (const selector of selectors) {
    const links = document.querySelectorAll(selector);
    for (const link of links) {
      const info = fromLinkElement(link, avatarUrl);
      if (info) return info;
    }
  }

  for (const selector of TEXT_FALLBACK_SELECTORS) {
    const els = document.querySelectorAll(selector);
    for (const el of els) {
      if (!isValidChannelCandidate(el)) continue;
      const text = (el.textContent ?? '').trim();
      const key = normalizeChannelKey(text);
      if (key) {
        return { key, name: text, avatarUrl };
      }
    }
  }

  return null;
}

const PLAYLIST_PANEL_SELECTORS: readonly string[] = [
  '#secondary ytd-playlist-panel-renderer:not([hidden])',
  'ytd-playlist-panel-renderer:not([hidden])',
  'ytm-playlist-panel-renderer:not([hidden])',
];

const PLAYLIST_ITEM_SELECTOR =
  'ytd-playlist-panel-video-renderer, ytm-playlist-panel-video-renderer';

const PLAYLIST_TITLE_SELECTOR =
  '#video-title, h4, .compact-media-item-headline, span#video-title';

function isPlaylistContext(): boolean {
  if (typeof location === 'undefined') return true;
  if (!location.search) return true;
  const params = new URLSearchParams(location.search);
  return params.has('list') || !location.pathname.startsWith('/watch');
}

/**
 * Extract the title of the next video in the active YouTube playlist queue,
 * or null if not watching a playlist or currently on the last item.
 */
export function extractNextPlaylistTitle(): string | null {
  if (!isPlaylistContext()) return null;

  for (const panelSelector of PLAYLIST_PANEL_SELECTORS) {
    const panels = document.querySelectorAll(panelSelector);
    for (const panel of panels) {
      if (!isValidChannelCandidate(panel)) continue;
      const items = Array.from(panel.querySelectorAll(PLAYLIST_ITEM_SELECTOR));
      if (items.length === 0) continue;

      const selectedIndex = items.findIndex(item => item.hasAttribute('selected'));
      if (selectedIndex < 0 || selectedIndex + 1 >= items.length) continue;

      for (let i = selectedIndex + 1; i < items.length; i++) {
        const nextItem = items[i]!;
        if (!isValidChannelCandidate(nextItem)) continue;
        const titleEl = nextItem.querySelector(PLAYLIST_TITLE_SELECTOR);
        const raw = titleEl?.getAttribute('title') || titleEl?.textContent || '';
        const cleaned = raw.replace(/\s+/g, ' ').trim();
        if (cleaned) return cleaned;
      }
    }
  }

  return null;
}

