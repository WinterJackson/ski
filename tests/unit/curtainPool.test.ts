import { afterEach, describe, expect, it, vi } from 'vitest';
import { CurtainIntermissionPool } from '../../src/content/curtainPool';
import {
  AI_CONFIG_STORAGE_KEY,
  AI_TOPIC_CACHE_STORAGE_KEY,
  AI_VIDEO_CACHE_STORAGE_KEY,
  buildVideoCacheKey,
  DEFAULT_AI_CONFIG,
} from '../../src/shared/aiStorage';
import { DEFAULT_SETTINGS, type SkiSettings } from '../../src/shared/settings';

function installContentMocks(initialLocal: Record<string, unknown>) {
  const localStore: Record<string, unknown> = { ...initialLocal };
  const sentMessages: unknown[] = [];

  (globalThis as unknown as { browser?: unknown }).browser = {
    storage: {
      local: {
        get: vi.fn(async (keys: Record<string, unknown>) => {
          const out: Record<string, unknown> = {};
          for (const [k, def] of Object.entries(keys)) {
            out[k] = k in localStore ? localStore[k] : def;
          }
          return out;
        }),
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(localStore, items);
        }),
      },
      onChanged: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
    },
    runtime: {
      sendMessage: vi.fn(async (msg: Record<string, unknown>) => {
        sentMessages.push(msg);
        if (msg.type === 'SKI_GET_OFFLINE_CURTAIN_BATCH') {
          return {
            items: [
              {
                text: 'Honey never spoils when sealed properly inside clean glass jars.',
                kind: 'fact',
                topic: 'science',
                source: 'offline',
              },
            ],
          };
        }
        return { ok: true };
      }),
    },
  };

  return { localStore, sentMessages };
}

describe('CurtainIntermissionPool', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('serves a local verified fact on opening pre-roll, then switches to standby video facts on later pods', async () => {
    const videoKey = buildVideoCacheKey({ videoId: 'abc123XYZ' });
    const { localStore, sentMessages } = installContentMocks({
      [AI_CONFIG_STORAGE_KEY]: {
        ...DEFAULT_AI_CONFIG,
        provider: 'gemini',
        geminiApiKey: 'AIzaValidKey',
      },
      [AI_TOPIC_CACHE_STORAGE_KEY]: null,
      [AI_VIDEO_CACHE_STORAGE_KEY]: {},
    });

    const settings: SkiSettings = {
      ...DEFAULT_SETTINGS,
      dimAds: true,
      curtainIntermissionMode: 'facts',
      curtainVideoContextEnabled: true,
    };

    const pool = new CurtainIntermissionPool();
    await pool.warm(settings);

    // 1. Opening pre-roll triggers immediately before standby facts exist -> serves local offline fact!
    const preRoll = pool.resolveEntryForPod(settings, {
      videoId: 'abc123XYZ',
      channelKey: '@3blue1brown',
      channelTitle: '3Blue1Brown',
      videoTitle: 'But what is a Fourier Transform?',
    });
    expect(preRoll?.source).toBe('offline');
    expect(preRoll?.kind).toBe('fact');

    // 2. Simulate background AI finishing 10 standby facts and storage updating
    localStore[AI_VIDEO_CACHE_STORAGE_KEY] = {
      [videoKey]: {
        videoKey,
        channelTitle: '3Blue1Brown',
        videoTitle: 'But what is a Fourier Transform?',
        facts: [
          'Grant Sanderson created custom open-source Manim software to animate math visually.',
          'Joseph Fourier showed signals break cleanly into sums of smooth sine waves.',
        ],
        shownIndices: [],
        updatedAt: Date.now(),
      },
    };
    await pool.warm(settings);

    // 3. Subsequent mid-roll ad pod draws from standby video facts and marks it shown
    const midRoll1 = pool.resolveEntryForPod(settings, {
      videoId: 'abc123XYZ',
      channelKey: '@3blue1brown',
      channelTitle: '3Blue1Brown',
      videoTitle: 'But what is a Fourier Transform?',
    });
    expect(midRoll1?.source).toBe('video-ai');
    expect(midRoll1?.kind).toBe('fact');

    const midRoll2 = pool.resolveEntryForPod(settings, {
      videoId: 'abc123XYZ',
      channelKey: '@3blue1brown',
      channelTitle: '3Blue1Brown',
      videoTitle: 'But what is a Fourier Transform?',
    });
    expect(midRoll2?.source).toBe('video-ai');
    expect(midRoll2?.text).not.toBe(midRoll1?.text);
    expect(
      sentMessages.some(
        (m) => (m as { type?: string }).type === 'SKI_MARK_VIDEO_FACT_SHOWN',
      ),
    ).toBe(true);

    pool.destroy();
  });
});
