/**
 * Unit tests for mobile touch (phones & tablets), Smart TV / Leanback
 * detection, and per-device first-run Auto-Skip defaults.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  isMobileTouchDevice,
  isSmartTVDevice,
  ensureDeviceAutoSkipDefault,
  DEVICE_AUTOSKIP_INIT_KEY,
} from '../../src/shared/device';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

describe('device detection & auto-skip defaults', () => {
  const originalMatchMedia = window.matchMedia;
  const originalMaxTouchPoints = navigator.maxTouchPoints;
  const originalUserAgent = navigator.userAgent;
  const originalBrowser = (globalThis as Record<string, unknown>).browser;

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    Object.defineProperty(navigator, 'maxTouchPoints', {
      value: originalMaxTouchPoints,
      configurable: true,
    });
    Object.defineProperty(navigator, 'userAgent', {
      value: originalUserAgent,
      configurable: true,
    });
    (globalThis as Record<string, unknown>).browser = originalBrowser;
    window.history.replaceState({}, '', '/');
    vi.restoreAllMocks();
  });

  it('detects touch phone via coarse pointer without false-positiving on touchscreen laptops', () => {
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 10, configurable: true });
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/125.0.0.0',
      configurable: true,
    });

    // Touchscreen laptop: fine pointer + hover present, no coarse pointer
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
      matches: q === '(pointer: fine)' || q === '(hover: hover)',
      media: q,
    })) as unknown as typeof window.matchMedia;
    expect(isMobileTouchDevice()).toBe(false);

    // Mobile phone: coarse pointer
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
      matches: q === '(pointer: coarse)' || q === '(hover: none)',
      media: q,
    })) as unknown as typeof window.matchMedia;
    expect(isMobileTouchDevice()).toBe(true);
  });

  it('detects tablets even when Desktop-site mode reports a fine pointer', () => {
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
      configurable: true,
    });
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
      matches: q === '(pointer: fine)',
      media: q,
    })) as unknown as typeof window.matchMedia;

    expect(isMobileTouchDevice()).toBe(true);
  });

  it('detects Smart TV / Leanback via /tv route, TV UA, or touchless Android TV Firefox', () => {
    window.history.replaceState({}, '', '/tv#/watch');
    expect(isSmartTVDevice()).toBe(true);

    window.history.replaceState({}, '', '/watch');
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Linux; Android 12; Android TV) Firefox/142.0',
      configurable: true,
    });
    expect(isSmartTVDevice()).toBe(true);

    // Real Firefox for Android on an Android TV box (no "Android TV" token, 0 touch points)
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 0, configurable: true });
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Android 12; Mobile; rv:142.0) Gecko/142.0 Firefox/142.0',
      configurable: true,
    });
    expect(isSmartTVDevice()).toBe(true);
  });

  it('enables autoSkip by default on first run for phone/tablet/TV even if desktop sync set autoSkip=false', async () => {
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
      matches: q === '(pointer: coarse)',
      media: q,
    })) as unknown as typeof window.matchMedia;

    const localStore: Record<string, unknown> = {};
    const syncSet = vi.fn().mockResolvedValue(undefined);
    const localSet = vi.fn().mockImplementation(async (obj: Record<string, unknown>) => {
      Object.assign(localStore, obj);
    });
    const localGet = vi.fn().mockImplementation(async (defaults: Record<string, unknown>) => ({
      ...defaults,
      ...localStore,
    }));

    (globalThis as Record<string, unknown>).browser = {
      storage: {
        local: { get: localGet, set: localSet },
        sync: { set: syncSet },
      },
    };

    // Simulate synced desktop settings (autoSkipConfigured: true, autoSkip: false) on a new phone
    const syncedFromDesktop = {
      ...DEFAULT_SETTINGS,
      autoSkip: false,
      autoSkipConfigured: true,
    };

    const firstRun = await ensureDeviceAutoSkipDefault(syncedFromDesktop);
    expect(firstRun.autoSkip).toBe(true);
    expect(localStore[DEVICE_AUTOSKIP_INIT_KEY]).toBe(true);
    expect(syncSet).toHaveBeenCalledWith({ autoSkip: true, autoSkipConfigured: true });

    // Second run respects if the user manually turned autoSkip OFF on this phone
    syncSet.mockClear();
    const afterManualDisable = await ensureDeviceAutoSkipDefault({
      ...firstRun,
      autoSkip: false,
    });
    expect(afterManualDisable.autoSkip).toBe(false);
    expect(syncSet).not.toHaveBeenCalled();
  });
});
