import {
  AI_CONFIG_STORAGE_KEY,
  AI_TOPIC_CACHE_STORAGE_KEY,
  AI_VIDEO_CACHE_STORAGE_KEY,
  type AiVideoCacheMap,
  buildTopicSignature,
  buildVideoCacheKey,
  DEFAULT_AI_CONFIG,
  hasConnectedAiProvider,
  loadAiConfig,
  loadAiTopicCache,
  loadVideoAiCacheMap,
  type SkiAiConfig,
  validateAiConfig,
} from '../shared/aiStorage';
import type { CurtainEntry } from '../shared/curtainValidator';
import type { SkiSettings } from '../shared/settings';

export interface ActiveVideoContext {
  videoId: string | null;
  channelKey: string | null;
  channelTitle: string | null;
  videoTitle: string | null;
}

/** Extracts the active YouTube video ID from /watch, /shorts/, /live/, or /embed/ URLs. */
export function extractActiveVideoId(loc: Pick<Location, 'pathname' | 'search'> = location): string | null {
  try {
    const params = new URLSearchParams(loc.search);
    const watchId = params.get('v')?.trim();
    if (watchId) return watchId;

    const pathMatch = /^\/(?:shorts|embed|live)\/([^/?#]+)/i.exec(loc.pathname);
    return pathMatch?.[1]?.trim() || null;
  } catch {
    return null;
  }
}

export class CurtainIntermissionPool {
  private offlineEntries: CurtainEntry[] = [];
  private aiTopicEntries: CurtainEntry[] = [];
  private aiTopicSignature = '';
  private aiConfig: SkiAiConfig = { ...DEFAULT_AI_CONFIG };
  private videoCacheMap: AiVideoCacheMap = {};
  private offlineIdx = 0;
  private aiTopicIdx = 0;
  private lastWarmSignature = '';
  private videoPrefetchTimer: ReturnType<typeof setTimeout> | null = null;
  private lastRequestedVideoKey = '';
  private storageListener:
    | ((changes: Record<string, { newValue?: unknown }>, areaName: string) => void)
    | null = null;

  constructor() {
    this.attachStorageSync();
  }

  private attachStorageSync(): void {
    try {
      if (!browser?.storage?.onChanged) return;
      this.storageListener = (changes, areaName) => {
        if (areaName !== 'local') return;
        if (changes[AI_CONFIG_STORAGE_KEY]) {
          this.aiConfig = validateAiConfig(changes[AI_CONFIG_STORAGE_KEY].newValue);
        }
        if (changes[AI_TOPIC_CACHE_STORAGE_KEY]) {
          void loadAiTopicCache().then((cache) => {
            if (cache) {
              this.aiTopicSignature = cache.signature;
              this.aiTopicEntries = cache.items;
              this.aiTopicIdx = 0;
            } else {
              this.aiTopicEntries = [];
              this.aiTopicSignature = '';
            }
          });
        }
        if (changes[AI_VIDEO_CACHE_STORAGE_KEY]) {
          void loadVideoAiCacheMap().then((map) => {
            this.videoCacheMap = map;
          });
        }
      };
      browser.storage.onChanged.addListener(this.storageListener);
    } catch {
      // Safe no-op in mocked environments without browser.storage.onChanged
    }
  }

  /** Pre-loads local offline facts and cached AI data so pod entry has 0 ms latency. */
  async warm(settings: SkiSettings): Promise<void> {
    if (!settings.dimAds || settings.curtainIntermissionMode === 'off') {
      return;
    }

    const [aiConfig, aiTopicCache, videoMap] = await Promise.all([
      loadAiConfig(),
      loadAiTopicCache(),
      loadVideoAiCacheMap(),
    ]);

    this.aiConfig = aiConfig;
    this.videoCacheMap = videoMap;
    const expectedSig = buildTopicSignature(settings);
    if (aiTopicCache && aiTopicCache.signature === expectedSig) {
      this.aiTopicSignature = aiTopicCache.signature;
      this.aiTopicEntries = aiTopicCache.items;
      this.aiTopicIdx = 0;
    } else {
      this.aiTopicSignature = expectedSig;
      this.aiTopicEntries = [];
    }

    if (this.lastWarmSignature !== expectedSig || this.offlineEntries.length === 0) {
      this.lastWarmSignature = expectedSig;
      await this.fetchOfflineSlices(settings);
    }

    if (hasConnectedAiProvider(this.aiConfig) && this.aiTopicEntries.length < 8) {
      try {
        void browser.runtime.sendMessage({ type: 'SKI_ENSURE_TOPIC_AI_CACHE' }).catch(() => {});
      } catch {
        // Non-critical
      }
    }
  }

  private async fetchOfflineSlices(settings: SkiSettings): Promise<void> {
    try {
      const mainRes = (await browser.runtime.sendMessage({
        type: 'SKI_GET_OFFLINE_CURTAIN_BATCH',
        topicMode: settings.curtainTopicMode,
        presetTopics: settings.curtainPresetTopics,
        limit: 80,
      })) as { items?: CurtainEntry[] } | undefined;

      if (Array.isArray(mainRes?.items) && mainRes.items.length > 0) {
        this.offlineEntries = mainRes.items;
        this.offlineIdx = 0;
      }
    } catch {
      // Safe fallback in environments without runtime messaging
    }
  }

  /** Cancels pending video-facts AI prefetch on SPA navigation. */
  cancelVideoPrefetch(): void {
    if (this.videoPrefetchTimer !== null) {
      clearTimeout(this.videoPrefetchTimer);
      this.videoPrefetchTimer = null;
    }
    this.lastRequestedVideoKey = '';
  }

  /**
   * Schedules a single debounced AI fetch for 10 channel/video standby facts
   * once metadata has settled (~800ms), never stalling ad entry.
   */
  scheduleVideoPrefetch(settings: SkiSettings, context: ActiveVideoContext): void {
    if (
      !settings.dimAds ||
      settings.curtainIntermissionMode === 'off' ||
      !settings.curtainVideoContextEnabled ||
      !hasConnectedAiProvider(this.aiConfig)
    ) {
      return;
    }

    const videoKey = buildVideoCacheKey(context);
    if (!videoKey || !context.videoTitle) {
      return;
    }
    if (this.videoCacheMap[videoKey]?.facts?.length) {
      return;
    }
    if (this.lastRequestedVideoKey === videoKey && this.videoPrefetchTimer !== null) {
      return;
    }

    if (this.videoPrefetchTimer !== null) {
      clearTimeout(this.videoPrefetchTimer);
    }
    this.lastRequestedVideoKey = videoKey;

    this.videoPrefetchTimer = setTimeout(() => {
      this.videoPrefetchTimer = null;
      try {
        void browser.runtime
          .sendMessage({
            type: 'SKI_PREFETCH_VIDEO_FACTS',
            videoKey,
            channelTitle: context.channelTitle ?? '',
            videoTitle: context.videoTitle ?? '',
          })
          .catch(() => {});
      } catch {
        // Non-critical
      }
    }, 800);
  }

  private drawOfflineFact(): CurtainEntry | null {
    if (this.offlineEntries.length === 0) return null;
    const picked = this.offlineEntries[this.offlineIdx % this.offlineEntries.length]!;
    this.offlineIdx += 1;
    return picked;
  }

  private drawAiTopicEntry(settings: SkiSettings): CurtainEntry | null {
    const expectedSig = buildTopicSignature(settings);
    if (this.aiTopicSignature !== expectedSig || this.aiTopicEntries.length === 0) {
      return null;
    }
    const picked = this.aiTopicEntries[this.aiTopicIdx % this.aiTopicEntries.length]!;
    this.aiTopicIdx += 1;
    return picked;
  }

  /**
   * Synchronously chooses ONE verified fact for an ad break / pod.
   * Called strictly once on pod entry so consecutive ads keep the same fact.
   */
  resolveEntryForPod(settings: SkiSettings, context: ActiveVideoContext): CurtainEntry | null {
    if (!settings.dimAds || settings.curtainIntermissionMode === 'off') {
      return null;
    }

    const aiConnected = hasConnectedAiProvider(this.aiConfig);
    const videoKey = buildVideoCacheKey(context);

    // 1. Video/Channel Context opt-in with AI connected:
    //    - Opening pre-roll (facts not yet generated): local verified fact immediately at 0ms.
    //    - Subsequent mid-roll breaks on the same video: pick 1 unshown standby fact out of 10.
    if (aiConnected && settings.curtainVideoContextEnabled) {
      const videoEntry = videoKey ? this.videoCacheMap[videoKey] : undefined;
      if (videoEntry && videoEntry.facts.length > 0) {
        let available = videoEntry.facts
          .map((_, idx) => idx)
          .filter((idx) => !videoEntry.shownIndices.includes(idx));
        let nextBase = videoEntry.shownIndices;
        if (available.length === 0) {
          available = videoEntry.facts.map((_, idx) => idx);
          nextBase = [];
        }
        const chosenIndex = available[Math.floor(Math.random() * available.length)]!;
        const chosenText = videoEntry.facts[chosenIndex]!;
        this.videoCacheMap[videoKey] = {
          ...videoEntry,
          shownIndices: [...nextBase, chosenIndex],
          updatedAt: Date.now(),
        };
        try {
          void browser.runtime
            .sendMessage({
              type: 'SKI_MARK_VIDEO_FACT_SHOWN',
              videoKey,
              factIndex: chosenIndex,
            })
            .catch(() => {});
        } catch {
          // Non-critical
        }
        return {
          text: chosenText,
          kind: 'fact',
          topic: videoEntry.channelTitle || 'video',
          source: 'video-ai',
        };
      }

      // Opening pre-roll break before standby video facts are ready -> local fact!
      return this.drawOfflineFact();
    }

    // 2. AI topic cache (when user connected AI & picked custom/preferred/random topics)
    if (aiConnected) {
      const aiPick = this.drawAiTopicEntry(settings);
      if (aiPick) return aiPick;
    }

    // 3. Universal offline 1,000-fact foundation
    return this.drawOfflineFact();
  }

  destroy(): void {
    this.cancelVideoPrefetch();
    if (this.storageListener) {
      try {
        browser.storage.onChanged.removeListener(this.storageListener);
      } catch {
        // Ignore
      }
      this.storageListener = null;
    }
  }
}
