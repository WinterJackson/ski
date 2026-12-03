/**
 * Device & platform environment detection helpers.
 * Distinguishes phones, tablets, and Smart TV / Leanback browsers from
 * standard desktop environments (including touchscreen laptops) and ensures
 * Auto-Skip defaults to ON per device on first run.
 */

import { saveSettings, type SkiSettings } from './settings';

export const DEVICE_AUTOSKIP_INIT_KEY = 'ski_device_autoskip_init';

const TV_UA_PATTERN =
  /\b(Android TV|GoogleTV|SMART-TV|SmartTV|BRAVIA|AFT[A-Z0-9]+|Tizen|Web0S|webOS|NetCast|Viera|Xbox|PlayStation|CrKey|Shield|MIBOX)\b/i;

const MOBILE_OR_TABLET_UA_PATTERN =
  /\b(Android|Mobile|iPhone|iPad|iPod|Tablet|Kindle|Silk)\b/i;

function safeMatchMedia(query: string): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false;
  } catch {
    return false;
  }
}

/**
 * Detect whether the current device is a phone or tablet (touch-first device).
 * Avoids false positives on touchscreen Windows/Linux laptops that have a fine
 * mouse/trackpad and hover capability.
 */
export function isMobileTouchDevice(): boolean {
  const maxTouch = typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0;
  if (maxTouch <= 0) return false;

  // If matchMedia is unavailable (e.g. jsdom without matchMedia), fall back to maxTouchPoints
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const hasCoarsePointer = safeMatchMedia('(pointer: coarse)');
  const hasNoHover = safeMatchMedia('(hover: none)');
  const hasFinePointer = safeMatchMedia('(pointer: fine)');
  const isMobileOrTabletUA = Boolean(ua && MOBILE_OR_TABLET_UA_PATTERN.test(ua));

  // Phones & tablets have a coarse primary pointer, no hover, or mobile/tablet UA with touch
  return hasCoarsePointer || hasNoHover || isMobileOrTabletUA || !hasFinePointer;
}

/**
 * Detect whether the extension is running in a Smart TV / Leanback browser
 * (e.g. youtube.com/tv, Android TV / Fire TV / Google TV / console browsers,
 * or hoverless 10-foot displays without a physical keyboard/mouse).
 */
export function isSmartTVDevice(): boolean {
  if (typeof location !== 'undefined' && location.pathname.startsWith('/tv')) {
    return true;
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (ua && TV_UA_PATTERN.test(ua)) {
    return true;
  }

  const maxTouch = typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0;

  // Android devices without a touchscreen (maxTouchPoints === 0) are Android TV / set-top boxes
  if (maxTouch === 0 && ua && /\bAndroid\b/i.test(ua)) {
    return true;
  }

  // Hoverless / non-fine-pointer large display without touch (typical D-pad / TV browser)
  if (typeof window !== 'undefined' && maxTouch === 0 && window.innerWidth >= 960) {
    const hasNoHover = safeMatchMedia('(hover: none)');
    const hasFinePointer = safeMatchMedia('(pointer: fine)');
    if (hasNoHover && !hasFinePointer) {
      return true;
    }
  }

  return false;
}

/** Mark this physical browser profile as having completed per-device Auto-Skip initialization */
export async function markDeviceAutoSkipConfigured(): Promise<void> {
  try {
    await browser.storage.local.set({ [DEVICE_AUTOSKIP_INIT_KEY]: true });
  } catch {
    // Non-critical in environments without extension storage
  }
}

/**
 * Ensure Phones, Tablets, and Smart TVs have Auto-Skip enabled by default on
 * first run for THIS physical device—even if Chrome/Firefox Sync pulled
 * `autoSkip: false` from a desktop PC or if the user opened Popup/Options
 * before visiting YouTube.
 */
export async function ensureDeviceAutoSkipDefault(settings: SkiSettings): Promise<SkiSettings> {
  let localInitialized: boolean;
  try {
    const res = await browser.storage.local.get({ [DEVICE_AUTOSKIP_INIT_KEY]: false });
    localInitialized = Boolean(res[DEVICE_AUTOSKIP_INIT_KEY]);
  } catch {
    // Fall back to sync flag if local storage is unavailable (e.g. tests)
    localInitialized = settings.autoSkipConfigured;
  }

  if (localInitialized) {
    return settings;
  }

  const needsAutoSkipDefault = isMobileTouchDevice() || isSmartTVDevice();

  try {
    await markDeviceAutoSkipConfigured();
    if (needsAutoSkipDefault && !settings.autoSkip) {
      await saveSettings({ autoSkip: true, autoSkipConfigured: true });
      console.debug(
        `[Ski] ${isSmartTVDevice() ? 'Smart TV / Leanback' : 'Mobile / Tablet'} detected — auto-skip enabled by default`
      );
      return { ...settings, autoSkip: true, autoSkipConfigured: true };
    }
    if (!settings.autoSkipConfigured) {
      await saveSettings({ autoSkipConfigured: true });
      return { ...settings, autoSkipConfigured: true };
    }
  } catch {
    // Non-critical — keep existing settings
  }

  return settings;
}
