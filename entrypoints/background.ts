/**
 * Background service worker.
 *
 * Responsibilities:
 * 1. First-run onboarding: open options page on install
 * 2. Badge management: show "ON" badge when auto-skip is enabled
 */

export default defineBackground(() => {
  // ── First-run: seed device default & open options page on install ──
  browser.runtime.onInstalled.addListener(async (details) => {
    if (details.reason === 'install') {
      try {
        const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
        const isMobileOrTVUA =
          /\b(Android|Mobile|iPhone|iPad|iPod|Tablet|Kindle|Silk|Android TV|GoogleTV|SMART-TV|SmartTV|BRAVIA|AFT[A-Z0-9]+|Tizen|Web0S|webOS|NetCast|Viera|Xbox|PlayStation|CrKey|Shield|MIBOX)\b/i.test(
            ua
          );
        const localRes = await browser.storage.local.get({ ski_device_autoskip_init: false });
        if (!localRes.ski_device_autoskip_init && isMobileOrTVUA) {
          await browser.storage.local.set({ ski_device_autoskip_init: true });
          await browser.storage.sync.set({ autoSkip: true, autoSkipConfigured: true });
        }
      } catch {
        // Non-critical — options/popup/content also run ensureDeviceAutoSkipDefault()
      }
      browser.runtime.openOptionsPage();
    }
  });

  // ── Badge: show "ON" when auto-skip is active ──

  /**
   * Get the badge API — browser.action (MV3) or browserAction (MV2).
   * WXT's browser polyfill may not alias these, so we check both.
   */
  function getBadgeApi(): typeof browser.action | null {
    if (typeof browser.action !== 'undefined') return browser.action;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const legacy = (browser as any).browserAction;
    if (typeof legacy !== 'undefined') return legacy;
    return null;
  }

  async function updateBadge(): Promise<void> {
    const api = getBadgeApi();
    if (!api) return;

    try {
      const result = await browser.storage.sync.get({ enabled: true, autoSkip: false });
      if (!result.enabled) {
        await api.setBadgeText({ text: 'OFF' });
        await api.setBadgeBackgroundColor({ color: '#8e8e93' });
      } else if (result.autoSkip) {
        await api.setBadgeText({ text: 'ON' });
        await api.setBadgeBackgroundColor({ color: '#3ea6ff' });
      } else {
        await api.setBadgeText({ text: '' });
      }
    } catch {
      // Non-critical — extension works without badge
    }
  }

  // Set initial badge state and refresh on browser startup
  updateBadge();
  browser.runtime.onStartup.addListener(() => {
    updateBadge();
  });

  // Update badge when settings change
  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'sync' && ('enabled' in changes || 'autoSkip' in changes)) {
      updateBadge();
    }
  });
});

