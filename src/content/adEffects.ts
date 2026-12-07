/**
 * Ad Effects module — Auto-Mute and Opaque Player Container Dimming during ads.
 *
 * Uses an Immediate-Enter / Debounced-Exit session state machine so audio stays
 * muted and the entire player container stays opaquely dimmed continuously across
 * consecutive ads (Ad 1 -> transition gap -> Ad 2 -> ...) until the final ad
 * finishes, then restores the exact pre-ad audio and visual state.
 */

import { isAdShowing, findSkipButton } from './detector';
import { dispatchMuteBridgeEvent } from './bridge';
import type { CurtainEntry } from '../shared/curtainValidator';

export const DIM_CLASS = '_ytc-dim';
export const DIM_STYLE_ID = '_ytc-dim-s';
export const DIM_OPACITY_VAR = '--ytc-dim-a';
export const MANUAL_DIM_ATTR = 'data-ytc-m';
export const CURTAIN_ATTR = 'data-ytc-c';
export const CURTAIN_BRAND_ATTR = 'data-ytc-cb';
export const CURTAIN_AVATAR_ATTR = 'data-ytc-ca';
export const CURTAIN_AVATAR_SOURCE_ATTR = 'data-ytc-cas';
export const CURTAIN_MONOGRAM_ATTR = 'data-ytc-cm';
export const CURTAIN_IMG_ATTR = 'data-ytc-ci';
export const CURTAIN_META_ATTR = 'data-ytc-cmeta';
export const CURTAIN_TITLE_ATTR = 'data-ytc-ct';
export const CURTAIN_CHANNEL_ATTR = 'data-ytc-cc';
export const CURTAIN_CENTER_ATTR = 'data-ytc-cf';
export const CURTAIN_CENTER_KIND_ATTR = 'data-ytc-cfk';
export const CURTAIN_CENTER_TEXT_ATTR = 'data-ytc-cft';
export const CURTAIN_FOOTER_ATTR = 'data-ytc-cfoot';
export const CURTAIN_LOGO_ATTR = 'data-ytc-cl';
export const CURTAIN_NEXT_TITLE_ATTR = 'data-ytc-cn';
export const SKIP_VISIBLE_ATTR = 'data-ytc-sv';
export const SKIP_BRANCH_ATTR = 'data-ytc-sb';
export const SKIP_STATIC_ATTR = 'data-ytc-ss';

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
let curtainTextLockedForPod = false;
let lockedCurtainEntry: CurtainEntry | null = null;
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

const CURTAIN_DISPLAY_FONT_FAMILY = '"Big Shoulders Display", "Impact", "Arial Narrow", sans-serif';

function getBundledDisplayFontFaceCss(): string {
  try {
    const rt = (
      globalThis as unknown as {
        browser?: { runtime?: { getURL?: (path: string) => string } };
      }
    ).browser?.runtime;
    if (typeof rt?.getURL !== 'function') return '';
    const fontUrl = rt.getURL('/fonts/BigShouldersDisplay-Latin.woff2');
    if (!fontUrl) return '';
    return (
      `@font-face{font-family:"Big Shoulders Display";font-style:normal;` +
      `font-weight:500 800;font-display:swap;` +
      `src:url("${fontUrl}") format("woff2");}`
    );
  } catch {
    return '';
  }
}

function buildDimStylesheet(): string {
  const fontFaceCss = getBundledDisplayFontFaceCss();
  const manualPlayer = `${PLAYER_CONTAINER_SELECTOR}.${DIM_CLASS}[${MANUAL_DIM_ATTR}="true"]`;
  const dimPlayer = `${PLAYER_CONTAINER_SELECTOR}.${DIM_CLASS}`;
  const sharedCurtainBase =
    'display:block!important;position:absolute!important;inset:0!important;' +
    'width:100%!important;height:100%!important;' +
    `background:rgba(0,0,0,var(${DIM_OPACITY_VAR},1))!important;` +
    'opacity:1!important;visibility:visible!important;pointer-events:none!important;';

  return (
    fontFaceCss +
    /* Ensure mobile & TV wrapper custom elements establish a positioning context and solid black backing */
    `:is(ytm-player, ytlr-player, .player-container).${DIM_CLASS}{position:relative!important;}` +
    `${dimPlayer}{background:#000!important;background-color:#000!important;}` +
    /* Pseudo-element fallback sits strictly behind the physical curtain (2147483644 < 2147483645) so curtain children remain visible */
    `${dimPlayer}::after{content:""!important;${sharedCurtainBase}z-index:2147483644!important;}` +
    /* Physical curtain establishes a self-contained container-query frame for responsive badge sizing without touching #movie_player */
    `${dimPlayer} > [${CURTAIN_ATTR}="true"]{${sharedCurtainBase}z-index:2147483645!important;container-type:size!important;}` +
    /* Top-left corner: circular channel profile image + video name & channel name */
    `${dimPlayer} > [${CURTAIN_ATTR}="true"] > [${CURTAIN_BRAND_ATTR}="true"]{` +
    'position:absolute!important;top:clamp(10px,3cqmin,24px)!important;left:clamp(10px,3cqmin,24px)!important;' +
    'max-width:min(640px,calc(100% - clamp(20px,6cqmin,48px)))!important;overflow:hidden!important;' +
    'display:flex!important;align-items:center!important;gap:clamp(8px,2cqmin,14px)!important;' +
    'opacity:1!important;pointer-events:none!important;user-select:none!important;}' +
    `${dimPlayer} > [${CURTAIN_ATTR}="true"] [${CURTAIN_AVATAR_ATTR}="true"]{` +
    'position:relative!important;flex-shrink:0!important;' +
    'width:clamp(28px,7cqmin,56px)!important;height:clamp(28px,7cqmin,56px)!important;' +
    'aspect-ratio:1/1!important;border-radius:50%!important;overflow:hidden!important;' +
    'background:#1c222d!important;border:2px solid rgba(255,255,255,0.22)!important;' +
    'box-shadow:0 2px 12px rgba(0,0,0,0.75)!important;box-sizing:border-box!important;display:flex!important;' +
    'align-items:center!important;justify-content:center!important;}' +
    `${dimPlayer} > [${CURTAIN_ATTR}="true"] [${CURTAIN_MONOGRAM_ATTR}="true"]{` +
    'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif!important;' +
    'font-size:clamp(12px,3cqmin,22px)!important;font-weight:700!important;' +
    'color:rgba(255,255,255,0.88)!important;line-height:1!important;text-transform:uppercase!important;}' +
    `${dimPlayer} > [${CURTAIN_ATTR}="true"] [${CURTAIN_AVATAR_ATTR}="true"] [${CURTAIN_IMG_ATTR}="true"]{` +
    'position:absolute!important;inset:0!important;width:100%!important;height:100%!important;' +
    'object-fit:cover!important;border-radius:50%!important;z-index:2!important;}' +
    `${dimPlayer} > [${CURTAIN_ATTR}="true"] [${CURTAIN_META_ATTR}="true"]{` +
    'min-width:0!important;display:flex!important;flex-direction:column!important;justify-content:center!important;gap:2px!important;}' +
    `${dimPlayer} > [${CURTAIN_ATTR}="true"] [${CURTAIN_TITLE_ATTR}="true"]{` +
    'display:block!important;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif!important;' +
    'font-size:clamp(11px,2.3cqmin,16px)!important;font-weight:600!important;line-height:1.25!important;' +
    'color:rgba(255,255,255,0.92)!important;white-space:nowrap!important;overflow:hidden!important;' +
    'text-overflow:ellipsis!important;text-shadow:0 1px 4px rgba(0,0,0,0.9)!important;}' +
    `${dimPlayer} > [${CURTAIN_ATTR}="true"] [${CURTAIN_CHANNEL_ATTR}="true"]{` +
    'display:block!important;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif!important;' +
    'font-size:clamp(10px,1.9cqmin,13px)!important;font-weight:500!important;line-height:1.2!important;' +
    'color:rgba(255,255,255,0.68)!important;white-space:nowrap!important;overflow:hidden!important;' +
    'text-overflow:ellipsis!important;text-shadow:0 1px 4px rgba(0,0,0,0.9)!important;}' +
    /* Bottom-left corner: circular Ski logo + next video in playlist (reserves bottom-right clearance for Skip button) */
    `${dimPlayer} > [${CURTAIN_ATTR}="true"] > [${CURTAIN_FOOTER_ATTR}="true"]{` +
    'position:absolute!important;bottom:clamp(10px,3cqmin,24px)!important;left:clamp(10px,3cqmin,24px)!important;' +
    'max-width:min(520px,calc(100% - clamp(10px,3cqmin,24px) - clamp(112px,28cqw,200px)))!important;overflow:hidden!important;' +
    'display:flex!important;align-items:center!important;gap:clamp(8px,1.8cqmin,12px)!important;' +
    'opacity:1!important;pointer-events:none!important;user-select:none!important;}' +
    `${dimPlayer} > [${CURTAIN_ATTR}="true"] [${CURTAIN_LOGO_ATTR}="true"]{` +
    'position:relative!important;flex-shrink:0!important;' +
    'width:clamp(24px,5.2cqmin,42px)!important;height:clamp(24px,5.2cqmin,42px)!important;' +
    'aspect-ratio:1/1!important;border-radius:50%!important;overflow:hidden!important;' +
    'background:#0e1420!important;border:1.5px solid rgba(62,166,255,0.45)!important;' +
    'box-shadow:0 2px 10px rgba(0,0,0,0.75)!important;box-sizing:border-box!important;display:block!important;}' +
    `${dimPlayer} > [${CURTAIN_ATTR}="true"] [${CURTAIN_LOGO_ATTR}="true"] svg{` +
    'display:block!important;width:100%!important;height:100%!important;border-radius:50%!important;}' +
    `${dimPlayer} > [${CURTAIN_ATTR}="true"] [${CURTAIN_NEXT_TITLE_ATTR}="true"]{` +
    'display:block!important;min-width:0!important;' +
    'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif!important;' +
    'font-size:clamp(11px,2cqmin,14px)!important;font-weight:500!important;line-height:1.25!important;' +
    'color:rgba(255,255,255,0.86)!important;white-space:nowrap!important;overflow:hidden!important;' +
    'text-overflow:ellipsis!important;text-shadow:0 1px 4px rgba(0,0,0,0.9)!important;}' +
    /* Left-aligned intermission fact slot: aligned cleanly with corner axes and clear of top/bottom corners & Skip button */
    `${dimPlayer} > [${CURTAIN_ATTR}="true"] > [${CURTAIN_CENTER_ATTR}="true"]{` +
    'position:absolute!important;inset:0!important;' +
    'display:flex!important;flex-direction:column!important;align-items:flex-start!important;justify-content:center!important;' +
    'text-align:left!important;padding:clamp(64px,18cqh,96px) clamp(24px,6cqw,72px) clamp(64px,18cqh,96px) clamp(10px,3cqmin,24px)!important;' +
    'gap:clamp(6px,1.5cqmin,10px)!important;box-sizing:border-box!important;' +
    'opacity:1!important;pointer-events:none!important;user-select:none!important;}' +
    `${dimPlayer} > [${CURTAIN_ATTR}="true"] [${CURTAIN_CENTER_KIND_ATTR}="true"]{` +
    'display:inline-block!important;padding:3px 10px!important;border-radius:999px!important;' +
    'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif!important;' +
    'font-size:clamp(10px,1.5cqmin,11px)!important;font-weight:700!important;letter-spacing:0.12em!important;' +
    'text-transform:uppercase!important;line-height:1.2!important;' +
    'color:rgba(62,166,255,0.94)!important;background:rgba(255,255,255,0.06)!important;' +
    'border:1px solid rgba(255,255,255,0.16)!important;}' +
    `${dimPlayer} > [${CURTAIN_ATTR}="true"] [${CURTAIN_CENTER_TEXT_ATTR}="true"]{` +
    'display:block!important;margin:0!important;max-width:min(720px,100%)!important;' +
    `font-family:${CURTAIN_DISPLAY_FONT_FAMILY}!important;` +
    'font-size:clamp(22px,4.4cqmin,44px)!important;font-weight:700!important;line-height:1.2!important;' +
    'letter-spacing:0.025em!important;text-align:left!important;' +
    'color:rgba(255,255,255,0.94)!important;text-shadow:0 2px 10px rgba(0,0,0,0.85)!important;' +
    'text-wrap:pretty!important;}' +
    `@container (max-height:155px){${dimPlayer} > [${CURTAIN_ATTR}="true"] [${CURTAIN_CHANNEL_ATTR}="true"]{display:none!important;}}` +
    `@container (max-height:220px), (max-width:360px){${dimPlayer} > [${CURTAIN_ATTR}="true"] > [${CURTAIN_CENTER_ATTR}="true"]{display:none!important;}}` +
    /* Keep hidden brand/meta/center/fallback nodes strictly hidden regardless of flex/block display rules above */
    `${dimPlayer} > [${CURTAIN_ATTR}="true"] > [${CURTAIN_BRAND_ATTR}="true"][hidden],` +
    `${dimPlayer} > [${CURTAIN_ATTR}="true"] > [${CURTAIN_CENTER_ATTR}="true"][hidden],` +
    `${dimPlayer} > [${CURTAIN_ATTR}="true"] [hidden]{display:none!important;}` +
    /* Keep full-player YouTube ad & interstitial wrapper layers transparent so no white/card backdrop can leak above curtain */
    `${dimPlayer} :is(${AD_WRAPPER_SELECTORS}){` +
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
  dispatchMuteBridgeEvent(muted);
}

function findPlayerVideo(player: Element | null): HTMLVideoElement | null {
  return (
    player?.querySelector<HTMLVideoElement>('video') ??
    document.querySelector<HTMLVideoElement>(
      '#movie_player video, #shorts-player video, .html5-video-player:not(#inline-preview-player) video, ytm-player video, ytlr-player video'
    )
  );
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  return el;
}

/**
 * Build the crisp inline vector Ski Logo fallback (exact colors & mark from public/icon.svg)
 * using createElementNS so YouTube's Trusted Types CSP never rejects DOM creation.
 */
function createSkiFallbackLogoSvg(): SVGSVGElement {
  const svg = createSvgEl('svg', {
    viewBox: '0 0 512 512',
    'aria-hidden': 'true',
  });

  const defs = createSvgEl('defs', {});
  const bgGrad = createSvgEl('linearGradient', {
    id: '_ytc-lg-bg',
    x1: '0%',
    y1: '0%',
    x2: '0%',
    y2: '100%',
  });
  bgGrad.appendChild(createSvgEl('stop', { offset: '0%', 'stop-color': '#18202c' }));
  bgGrad.appendChild(createSvgEl('stop', { offset: '100%', 'stop-color': '#0a0e16' }));

  const symGrad = createSvgEl('linearGradient', {
    id: '_ytc-lg-sym',
    x1: '0%',
    y1: '0%',
    x2: '0%',
    y2: '100%',
  });
  symGrad.appendChild(createSvgEl('stop', { offset: '0%', 'stop-color': '#00f0ff' }));
  symGrad.appendChild(createSvgEl('stop', { offset: '100%', 'stop-color': '#0072ff' }));

  defs.appendChild(bgGrad);
  defs.appendChild(symGrad);
  svg.appendChild(defs);

  svg.appendChild(
    createSvgEl('rect', {
      x: '0',
      y: '0',
      width: '512',
      height: '512',
      fill: 'url(#_ytc-lg-bg)',
    }),
  );

  svg.appendChild(
    createSvgEl('path', {
      d: 'M 136 148 L 246 256 L 136 364 Z',
      fill: 'url(#_ytc-lg-sym)',
      stroke: 'url(#_ytc-lg-sym)',
      'stroke-width': '6',
      'stroke-linejoin': 'round',
    }),
  );
  svg.appendChild(
    createSvgEl('path', {
      d: 'M 238 148 L 348 256 L 238 364 Z',
      fill: 'url(#_ytc-lg-sym)',
      stroke: 'url(#_ytc-lg-sym)',
      'stroke-width': '6',
      'stroke-linejoin': 'round',
    }),
  );
  svg.appendChild(
    createSvgEl('rect', {
      x: '352',
      y: '148',
      width: '36',
      height: '216',
      rx: '10',
      ry: '10',
      fill: 'url(#_ytc-lg-sym)',
    }),
  );

  return svg;
}

function syncTopBrandMeta(
  source: 'channel' | 'monogram',
  brand: HTMLElement,
  badge: HTMLElement,
  monogramEl: HTMLElement | null,
  titleEl: HTMLElement | null,
  channelEl: HTMLElement | null,
): void {
  badge.setAttribute(CURTAIN_AVATAR_SOURCE_ATTR, source);

  const videoTitle = badge.dataset.videoTitle ?? '';
  const channelName = badge.dataset.channelName ?? '';
  const hasChannelImage = source === 'channel';
  const hasAnyTopInfo = hasChannelImage || Boolean(videoTitle) || Boolean(channelName);

  brand.hidden = !hasAnyTopInfo;
  brand.style.display = hasAnyTopInfo ? 'flex' : 'none';

  if (monogramEl) {
    const initialSource = channelName.replace(/^@/, '') || videoTitle;
    const initial = initialSource.trim().charAt(0).toUpperCase() || '▶';
    monogramEl.textContent = initial;
    monogramEl.hidden = hasChannelImage;
    monogramEl.style.display = hasChannelImage ? 'none' : 'block';
  }

  if (titleEl) {
    if (videoTitle) {
      titleEl.textContent = videoTitle;
      titleEl.hidden = false;
      titleEl.style.display = 'block';
    } else {
      titleEl.textContent = '';
      titleEl.hidden = true;
      titleEl.style.display = 'none';
    }
  }

  if (channelEl) {
    if (channelName) {
      channelEl.textContent = channelName;
      channelEl.hidden = false;
      channelEl.style.display = 'block';
    } else {
      channelEl.textContent = '';
      channelEl.hidden = true;
      channelEl.style.display = 'none';
    }
  }
}

function ensureCurtainTopBrand(curtain: HTMLElement, options: AdEffectsOptions): void {
  const nextUrl = typeof options.channelAvatarUrl === 'string' ? options.channelAvatarUrl.trim() : '';
  const nextName = typeof options.channelName === 'string' ? options.channelName.trim() : '';
  const nextTitle = typeof options.videoTitle === 'string' ? options.videoTitle.trim() : '';

  let brand = curtain.querySelector<HTMLElement>(`:scope > [${CURTAIN_BRAND_ATTR}="true"]`);
  let badge = brand?.querySelector<HTMLElement>(`[${CURTAIN_AVATAR_ATTR}="true"]`) ?? null;

  if (
    brand &&
    badge &&
    (badge.dataset.avatarUrl ?? '') === nextUrl &&
    (badge.dataset.channelName ?? '') === nextName &&
    (badge.dataset.videoTitle ?? '') === nextTitle
  ) {
    return;
  }

  let img: HTMLImageElement | null;
  let monogramEl: HTMLElement | null;
  let titleEl: HTMLElement | null;
  let channelEl: HTMLElement | null;

  if (!brand || !badge) {
    brand = document.createElement('div');
    brand.setAttribute(CURTAIN_BRAND_ATTR, 'true');
    brand.setAttribute('aria-hidden', 'true');

    badge = document.createElement('div');
    badge.setAttribute(CURTAIN_AVATAR_ATTR, 'true');

    monogramEl = document.createElement('span');
    monogramEl.setAttribute(CURTAIN_MONOGRAM_ATTR, 'true');

    img = document.createElement('img');
    img.setAttribute(CURTAIN_IMG_ATTR, 'true');
    img.alt = '';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.hidden = true;
    img.style.display = 'none';

    const meta = document.createElement('div');
    meta.setAttribute(CURTAIN_META_ATTR, 'true');
    titleEl = document.createElement('span');
    titleEl.setAttribute(CURTAIN_TITLE_ATTR, 'true');
    channelEl = document.createElement('span');
    channelEl.setAttribute(CURTAIN_CHANNEL_ATTR, 'true');
    meta.appendChild(titleEl);
    meta.appendChild(channelEl);

    const activeBrand = brand;
    const activeBadge = badge;
    const activeMonogram = monogramEl;
    const activeTitle = titleEl;
    const activeChannel = channelEl;
    img.addEventListener('load', () => {
      if (img && img.dataset.activeUrl && img.src === img.dataset.activeUrl && img.naturalWidth > 0) {
        img.hidden = false;
        img.style.display = 'block';
        syncTopBrandMeta('channel', activeBrand, activeBadge, activeMonogram, activeTitle, activeChannel);
      }
    });
    img.addEventListener('error', () => {
      if (img) {
        img.hidden = true;
        img.style.display = 'none';
      }
      syncTopBrandMeta('monogram', activeBrand, activeBadge, activeMonogram, activeTitle, activeChannel);
    });

    badge.appendChild(monogramEl);
    badge.appendChild(img);
    brand.appendChild(badge);
    brand.appendChild(meta);
    curtain.appendChild(brand);
  } else {
    img = badge.querySelector<HTMLImageElement>(`[${CURTAIN_IMG_ATTR}="true"]`);
    monogramEl = badge.querySelector<HTMLElement>(`[${CURTAIN_MONOGRAM_ATTR}="true"]`);
    titleEl = brand.querySelector<HTMLElement>(`[${CURTAIN_TITLE_ATTR}="true"]`);
    channelEl = brand.querySelector<HTMLElement>(`[${CURTAIN_CHANNEL_ATTR}="true"]`);
  }

  badge.dataset.avatarUrl = nextUrl;
  badge.dataset.channelName = nextName;
  badge.dataset.videoTitle = nextTitle;
  if (nextName) {
    badge.title = nextName;
  } else {
    badge.removeAttribute('title');
  }

  if (!img) return;

  if (!nextUrl) {
    img.dataset.activeUrl = '';
    img.removeAttribute('src');
    img.hidden = true;
    img.style.display = 'none';
    syncTopBrandMeta('monogram', brand, badge, monogramEl, titleEl, channelEl);
    return;
  }

  const prevUrl = img.dataset.activeUrl ?? '';
  img.dataset.activeUrl = nextUrl;
  if (prevUrl !== nextUrl || img.getAttribute('src') !== nextUrl) {
    img.hidden = true;
    img.style.display = 'none';
    syncTopBrandMeta('monogram', brand, badge, monogramEl, titleEl, channelEl);
    img.src = nextUrl;
  }

  if (img.complete && img.naturalWidth > 0) {
    img.hidden = false;
    img.style.display = 'block';
    syncTopBrandMeta('channel', brand, badge, monogramEl, titleEl, channelEl);
  }
}

function ensureCurtainBottomFooter(curtain: HTMLElement, options: AdEffectsOptions): void {
  const nextPlaylistTitle =
    typeof options.nextPlaylistTitle === 'string' ? options.nextPlaylistTitle.trim() : '';

  let footer = curtain.querySelector<HTMLElement>(`:scope > [${CURTAIN_FOOTER_ATTR}="true"]`);
  if (footer && (footer.dataset.nextPlaylistTitle ?? '') === nextPlaylistTitle) {
    return;
  }

  let nextTitleEl: HTMLElement | null;
  if (!footer) {
    footer = document.createElement('div');
    footer.setAttribute(CURTAIN_FOOTER_ATTR, 'true');
    footer.setAttribute('aria-hidden', 'true');

    const logo = document.createElement('div');
    logo.setAttribute(CURTAIN_LOGO_ATTR, 'true');
    logo.appendChild(createSkiFallbackLogoSvg());

    nextTitleEl = document.createElement('span');
    nextTitleEl.setAttribute(CURTAIN_NEXT_TITLE_ATTR, 'true');

    footer.appendChild(logo);
    footer.appendChild(nextTitleEl);
    curtain.appendChild(footer);
  } else {
    nextTitleEl = footer.querySelector<HTMLElement>(`[${CURTAIN_NEXT_TITLE_ATTR}="true"]`);
  }

  footer.dataset.nextPlaylistTitle = nextPlaylistTitle;
  if (!nextTitleEl) return;

  if (nextPlaylistTitle) {
    nextTitleEl.textContent = nextPlaylistTitle;
    nextTitleEl.hidden = false;
    nextTitleEl.style.display = 'block';
  } else {
    nextTitleEl.textContent = '';
    nextTitleEl.hidden = true;
    nextTitleEl.style.display = 'none';
  }
}

function formatCenterBadgeLabel(entry: CurtainEntry): string {
  if (entry.source === 'video-ai') return 'Video Fact';
  if (entry.source === 'ai') return 'AI Fact';
  return 'Did You Know';
}

function ensureCurtainCenterMessage(curtain: HTMLElement, entry: CurtainEntry | null): void {
  let center = curtain.querySelector<HTMLElement>(`:scope > [${CURTAIN_CENTER_ATTR}="true"]`);
  let kindEl: HTMLElement | null;
  let textEl: HTMLElement | null;

  if (!center) {
    center = document.createElement('div');
    center.setAttribute(CURTAIN_CENTER_ATTR, 'true');
    center.setAttribute('aria-hidden', 'true');

    kindEl = document.createElement('span');
    kindEl.setAttribute(CURTAIN_CENTER_KIND_ATTR, 'true');

    textEl = document.createElement('p');
    textEl.setAttribute(CURTAIN_CENTER_TEXT_ATTR, 'true');

    center.appendChild(kindEl);
    center.appendChild(textEl);
    curtain.appendChild(center);
  } else {
    kindEl = center.querySelector<HTMLElement>(`[${CURTAIN_CENTER_KIND_ATTR}="true"]`);
    textEl = center.querySelector<HTMLElement>(`[${CURTAIN_CENTER_TEXT_ATTR}="true"]`);
  }

  if (!entry || !entry.text.trim()) {
    center.hidden = true;
    center.style.display = 'none';
    if (kindEl) kindEl.textContent = '';
    if (textEl) textEl.textContent = '';
    return;
  }

  const label = formatCenterBadgeLabel(entry);
  if (kindEl && kindEl.textContent !== label) {
    kindEl.textContent = label;
  }
  if (textEl && textEl.textContent !== entry.text) {
    textEl.textContent = entry.text;
  }
  center.hidden = false;
  center.style.display = 'flex';
}

function ensureCurtainElement(player: Element, options: AdEffectsOptions): void {
  let curtain = player.querySelector<HTMLElement>(`:scope > [${CURTAIN_ATTR}="true"]`);
  if (curtain) {
    if (curtain !== player.lastElementChild) {
      player.appendChild(curtain);
    }
  } else {
    curtain = document.createElement('div');
    curtain.setAttribute(CURTAIN_ATTR, 'true');
    curtain.setAttribute('aria-hidden', 'true');
    player.appendChild(curtain);
  }
  ensureCurtainTopBrand(curtain, options);
  ensureCurtainCenterMessage(curtain, lockedCurtainEntry);
  ensureCurtainBottomFooter(curtain, options);
}

function removeCurtainElement(player: Element): void {
  player.querySelectorAll(`[${CURTAIN_ATTR}]`).forEach(el => el.remove());
}

function applyDimClass(player: Element, revealSkipButton: boolean, options: AdEffectsOptions): void {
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
  ensureCurtainElement(player, options);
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
  /** Active video creator avatar URL displayed in the top-left of the blackout curtain */
  channelAvatarUrl?: string | null;
  /** Active video creator display name */
  channelName?: string | null;
  /** Active video title displayed beside the circular avatar */
  videoTitle?: string | null;
  /** Title of the next video in playlist displayed beside bottom-left Ski logo */
  nextPlaylistTitle?: string | null;
  /** Whether centered curtain facts/jokes are enabled (false when curtainIntermissionMode === 'off') */
  curtainIntermissionEnabled?: boolean;
  /** Synchronous resolver called strictly ONCE when entering an ad break/pod */
  resolveCurtainEntry?: (() => CurtainEntry | null) | null;
  /** Direct pre-selected center curtain entry (mainly for unit/E2E testing) */
  curtainEntry?: CurtainEntry | null;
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
    curtainTextLockedForPod = false;
    lockedCurtainEntry = null;
    clearSkipButtonElevation(player);
    removeDimClass(player);
  } else if (options.curtainIntermissionEnabled === false) {
    lockedCurtainEntry = null;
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
      if (options.curtainIntermissionEnabled === false) {
        lockedCurtainEntry = null;
      } else if (!curtainTextLockedForPod) {
        curtainTextLockedForPod = true;
        lockedCurtainEntry = options.resolveCurtainEntry
          ? options.resolveCurtainEntry()
          : (options.curtainEntry ?? null);
      }

      const revealSkip = options.revealSkipButton !== false;
      ensureDimStyle();
      syncDimOpacityVar(options.dimOpacity);
      applyDimClass(player, revealSkip, options);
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
    applyDimClass(player, options.revealSkipButton !== false, options);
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
  curtainTextLockedForPod = false;
  lockedCurtainEntry = null;
  pendingNextAdInPod = false;
  knownFinalAdInPod = false;
  activePlayer = null;
  activeOptions = null;
}

/** Reset internal session & timer state (primarily for unit tests and navigation) */
export function resetAdEffectsState(): void {
  cancelRestoreTimer();
  effectsSessionActive = false;
  curtainTextLockedForPod = false;
  lockedCurtainEntry = null;
  wasMutedBeforeAd = null;
  mutedByAdSession = false;
  pendingNextAdInPod = false;
  knownFinalAdInPod = false;
  activePlayer = null;
  activeOptions = null;
  lastAppliedAlpha = null;
}
