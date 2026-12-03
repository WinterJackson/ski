/**
 * Background service worker.
 *
 * Responsibilities:
 * 1. First-run onboarding: seed device Auto-Skip defaults & open options page on install
 * 2. Badge management: show "ON" when auto-skip is active, "OFF" when paused,
 *    and per-tab "SUP" (green) on allowlisted creator channels
 */

import {
  isChannelAllowlisted,
  loadSettings,
  saveSettings,
  subscribeSettingsChanges,
  type SkiSettings,
} from '../src/shared/settings';

export default defineBackground(() => {
  /** Known active creator channel key per tab (null when page has no creator) */
  const tabChannels = new Map<number, string | null>();

  // ── First-run: seed device default & open options page on install ──
  browser.runtime.onInstalled.addListener(async (details) => {
    if (details.reason === 'install') {
      try {
        const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
        const isMobileOrTVUA =
          /\b(Android|Mobile|iPhone|iPad|iPod|Tablet|Kindle|Silk|Android TV|GoogleTV|SMART-TV|SmartTV|BRAVIA|AFT[A-Z0-9]+|Tizen|Web0S|webOS|NetCast|Viera|Xbox|PlayStation|CrKey|Shield|MIBOX)\b/i.test(
            ua,
          );
        const localRes = await browser.storage.local.get({ ski_device_autoskip_init: false });
        if (!localRes.ski_device_autoskip_init && isMobileOrTVUA) {
          await browser.storage.local.set({ ski_device_autoskip_init: true });
          await saveSettings({ autoSkip: true, autoSkipConfigured: true });
        }
      } catch {
        // Non-critical — options/popup/content also run ensureDeviceAutoSkipDefault()
      }
      browser.runtime.openOptionsPage();
    }
  });

  // ── Badge: show "ON" / "OFF" globally and "SUP" per allowlisted creator tab ──

  function getBadgeApi(): typeof browser.action | null {
    if (typeof browser.action !== 'undefined') return browser.action;
    const legacy = (browser as unknown as { browserAction?: typeof browser.action }).browserAction;
    if (typeof legacy !== 'undefined') return legacy;
    return null;
  }

  async function applyBadgeForSettings(settings: SkiSettings, tabId?: number): Promise<void> {
    const api = getBadgeApi();
    if (!api) return;

    try {
      if (tabId !== undefined) {
        const tabChannelKey = tabChannels.get(tabId) ?? null;
        if (settings.enabled && isChannelAllowlisted(tabChannelKey, settings.allowlistedChannels)) {
          await api.setBadgeText({ tabId, text: 'SUP' });
          await api.setBadgeBackgroundColor({ tabId, color: '#30d158' });
          return;
        }
        // Reset tab override back to global badge text/color
        await api.setBadgeText({
          tabId,
          text: !settings.enabled ? 'OFF' : settings.autoSkip ? 'ON' : '',
        });
        await api.setBadgeBackgroundColor({
          tabId,
          color: !settings.enabled ? '#8e8e93' : '#3ea6ff',
        });
        return;
      }

      if (!settings.enabled) {
        await api.setBadgeText({ text: 'OFF' });
        await api.setBadgeBackgroundColor({ color: '#8e8e93' });
      } else if (settings.autoSkip) {
        await api.setBadgeText({ text: 'ON' });
        await api.setBadgeBackgroundColor({ color: '#3ea6ff' });
      } else {
        await api.setBadgeText({ text: '' });
      }

      // Refresh every tracked YouTube tab so SUP/ON/OFF badges stay accurate immediately
      for (const trackedTabId of tabChannels.keys()) {
        await applyBadgeForSettings(settings, trackedTabId);
      }
    } catch {
      // Non-critical — extension works without badge
    }
  }

  async function updateBadge(tabId?: number): Promise<void> {
    const settings = await loadSettings();
    await applyBadgeForSettings(settings, tabId);
  }

  // Receive creator allowlist status from YouTube content tabs
  browser.runtime.onMessage.addListener((msg, sender) => {
    if (!msg || typeof msg !== 'object') return;
    if ((msg as { type?: string }).type !== 'SKI_CHANNEL_STATE') return;
    const tabId = sender.tab?.id;
    if (tabId === undefined) return;

    const payload = msg as { channel?: { key?: string } | null };
    const channelKey = payload.channel?.key ? payload.channel.key : null;
    tabChannels.set(tabId, channelKey);
    void updateBadge(tabId);
  });

  // Clean up closed tabs from allowlist cache
  browser.tabs?.onRemoved?.addListener((tabId) => {
    tabChannels.delete(tabId);
  });

  // Set initial badge state and refresh on browser startup
  void updateBadge();
  browser.runtime.onStartup.addListener(() => {
    void updateBadge();
  });

  // Update badge whenever settings change (sync or device-local mode)
  subscribeSettingsChanges((nextSettings) => {
    void applyBadgeForSettings(nextSettings);
  });
});
