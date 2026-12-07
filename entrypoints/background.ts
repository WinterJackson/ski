/**
 * Background service worker.
 *
 * Responsibilities:
 * 1. First-run onboarding: seed device Auto-Skip defaults & open options page on install
 * 2. Badge management: show "ON" when auto-skip is active, "OFF" when paused,
 *    and per-tab "SUP" (green) on allowlisted creator channels
 */

import { getOfflineCurtainBatch } from '../src/background/offlinePack';
import {
  AiProviderError,
  computeCooldownMs,
  generateTopicBatch,
  generateVideoStandbyFacts,
  testAiConnection,
} from '../src/shared/aiProvider';
import {
  buildTopicSignature,
  getVideoAiCacheEntry,
  hasConnectedAiProvider,
  loadAiConfig,
  loadAiTopicCache,
  loadVideoAiCacheMap,
  MAX_VIDEO_STANDBY_FACTS,
  saveAiConfig,
  saveAiTopicCache,
  upsertVideoAiCacheEntry,
  validateAiConfig,
} from '../src/shared/aiStorage';
import { PRESET_CURTAIN_TOPICS } from '../src/shared/curtainValidator';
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
  /** In-flight deduplication for AI topic & per-video generation */
  const inFlightTopicRequests = new Map<string, Promise<{ ok: boolean; count?: number; error?: string }>>();
  const inFlightVideoRequests = new Map<string, Promise<{ ok: boolean; count?: number; error?: string }>>();

  function resolveEffectiveTopics(settings: SkiSettings): string[] {
    if (settings.curtainTopicMode === 'selected') {
      const combined = [...settings.curtainPresetTopics, ...settings.curtainCustomTopics];
      if (combined.length > 0) {
        return combined;
      }
    }
    return PRESET_CURTAIN_TOPICS.map((t) => t.label);
  }

  async function recordAiProviderFailure(err: unknown): Promise<string> {
    if (err instanceof AiProviderError) {
      await saveAiConfig({
        verified: false,
        cooldownUntil: Date.now() + computeCooldownMs(err.code),
        lastError: err.message,
      });
      return err.message;
    }
    const msg = err instanceof Error ? err.message : 'AI generation failed.';
    await saveAiConfig({
      verified: false,
      cooldownUntil: Date.now() + 2 * 60_000,
      lastError: msg,
    });
    return msg;
  }

  async function runTopicCacheGeneration(
    force = false,
  ): Promise<{ ok: boolean; cached?: boolean; count?: number; skipped?: boolean; error?: string }> {
    const [settings, config] = await Promise.all([loadSettings(), loadAiConfig()]);
    if (settings.curtainIntermissionMode === 'off' || !hasConnectedAiProvider(config)) {
      return { ok: false, skipped: true };
    }
    if (!force && Date.now() < config.cooldownUntil) {
      return { ok: false, skipped: true, error: config.lastError || 'Provider cooling down.' };
    }

    const signature = buildTopicSignature(settings);
    if (!force) {
      const existing = await loadAiTopicCache();
      if (existing && existing.signature === signature && existing.items.length >= 8) {
        return { ok: true, cached: true, count: existing.items.length };
      }
    }

    const existingPromise = inFlightTopicRequests.get(signature);
    if (existingPromise) {
      return existingPromise;
    }

    const job = (async () => {
      try {
        const topics = resolveEffectiveTopics(settings);
        const items = await generateTopicBatch(config, {
          topics,
          customPrompt: settings.curtainTopicPrompt,
        });
        await saveAiTopicCache({
          signature,
          items,
          updatedAt: Date.now(),
        });
        await saveAiConfig({ verified: true, cooldownUntil: 0, lastError: '' });
        return { ok: true, count: items.length };
      } catch (err) {
        const error = await recordAiProviderFailure(err);
        return { ok: false, error };
      } finally {
        inFlightTopicRequests.delete(signature);
      }
    })();

    inFlightTopicRequests.set(signature, job);
    return job;
  }

  async function runVideoFactsPrefetch(payload: {
    videoKey?: string;
    channelTitle?: string;
    videoTitle?: string;
  }): Promise<{ ok: boolean; cached?: boolean; count?: number; skipped?: boolean; error?: string }> {
    const videoKey = typeof payload.videoKey === 'string' ? payload.videoKey.trim() : '';
    const videoTitle = typeof payload.videoTitle === 'string' ? payload.videoTitle.trim() : '';
    const channelTitle = typeof payload.channelTitle === 'string' ? payload.channelTitle.trim() : '';

    if (!videoKey || !videoTitle) {
      return { ok: false, skipped: true };
    }

    const [settings, config] = await Promise.all([loadSettings(), loadAiConfig()]);
    if (
      !settings.dimAds ||
      settings.curtainIntermissionMode === 'off' ||
      !settings.curtainVideoContextEnabled ||
      !hasConnectedAiProvider(config)
    ) {
      return { ok: false, skipped: true };
    }
    if (Date.now() < config.cooldownUntil) {
      return { ok: false, skipped: true, error: config.lastError || 'Provider cooling down.' };
    }

    const existing = await getVideoAiCacheEntry(videoKey);
    if (existing && existing.facts.length > 0) {
      return { ok: true, cached: true, count: existing.facts.length };
    }

    const pending = inFlightVideoRequests.get(videoKey);
    if (pending) {
      return pending;
    }

    const job = (async () => {
      try {
        const facts = await generateVideoStandbyFacts(config, {
          channelTitle: channelTitle || 'YouTube creator',
          videoTitle,
          customPrompt: settings.curtainTopicPrompt,
        });
        await upsertVideoAiCacheEntry({
          videoKey,
          channelTitle,
          videoTitle,
          facts: facts.slice(0, MAX_VIDEO_STANDBY_FACTS),
          shownIndices: [],
          updatedAt: Date.now(),
        });
        await saveAiConfig({ verified: true, cooldownUntil: 0, lastError: '' });
        return { ok: true, count: facts.length };
      } catch (err) {
        const error = await recordAiProviderFailure(err);
        return { ok: false, error };
      } finally {
        inFlightVideoRequests.delete(videoKey);
      }
    })();

    inFlightVideoRequests.set(videoKey, job);
    return job;
  }

  async function markVideoFactShown(videoKey: string, factIndex: number): Promise<void> {
    if (!videoKey || !Number.isInteger(factIndex) || factIndex < 0) return;
    const map = await loadVideoAiCacheMap();
    const entry = map[videoKey];
    if (!entry || factIndex >= entry.facts.length) return;

    const alreadyFull = entry.shownIndices.length >= entry.facts.length;
    const nextShown = alreadyFull
      ? [factIndex]
      : entry.shownIndices.includes(factIndex)
        ? entry.shownIndices
        : [...entry.shownIndices, factIndex];

    await upsertVideoAiCacheEntry({
      ...entry,
      shownIndices: nextShown,
      updatedAt: Date.now(),
    });
  }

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

  // Receive creator allowlist status & curtain/AI orchestration requests
  browser.runtime.onMessage.addListener((msg, sender) => {
    if (!msg || typeof msg !== 'object') return;
    const record = msg as Record<string, unknown>;
    const type = typeof record.type === 'string' ? record.type : '';

    if (type === 'SKI_CHANNEL_STATE') {
      const tabId = sender.tab?.id;
      if (tabId === undefined) return;
      const payload = record as { channel?: { key?: string } | null };
      const channelKey = payload.channel?.key ? payload.channel.key : null;
      tabChannels.set(tabId, channelKey);
      void updateBadge(tabId);
      return;
    }

    if (type === 'SKI_GET_OFFLINE_CURTAIN_BATCH') {
      const topicMode = record.topicMode === 'selected' ? 'selected' : 'random';
      const presetTopics = Array.isArray(record.presetTopics)
        ? record.presetTopics.filter((item): item is string => typeof item === 'string')
        : [];
      const limit = typeof record.limit === 'number' ? record.limit : 60;
      return Promise.resolve({
        items: getOfflineCurtainBatch({ topicMode, presetTopics, limit }),
      });
    }

    if (type === 'SKI_ENSURE_TOPIC_AI_CACHE') {
      return runTopicCacheGeneration(false);
    }

    if (type === 'SKI_FORCE_REFRESH_TOPIC_AI') {
      return runTopicCacheGeneration(true);
    }

    if (type === 'SKI_PREFETCH_VIDEO_FACTS') {
      return runVideoFactsPrefetch({
        videoKey: typeof record.videoKey === 'string' ? record.videoKey : undefined,
        channelTitle: typeof record.channelTitle === 'string' ? record.channelTitle : undefined,
        videoTitle: typeof record.videoTitle === 'string' ? record.videoTitle : undefined,
      });
    }

    if (type === 'SKI_MARK_VIDEO_FACT_SHOWN') {
      const videoKey = typeof record.videoKey === 'string' ? record.videoKey : '';
      const factIndex = typeof record.factIndex === 'number' ? record.factIndex : -1;
      return markVideoFactShown(videoKey, factIndex).then(() => ({ ok: true }));
    }

    if (type === 'SKI_TEST_AI_CONNECTION') {
      return (async () => {
        const config = record.config ? validateAiConfig(record.config) : await loadAiConfig();
        return testAiConnection(config);
      })();
    }

    return;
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
