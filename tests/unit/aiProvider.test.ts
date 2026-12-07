import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AiProviderError,
  buildTopicBatchPrompt,
  buildVideoContextFactsPrompt,
  generateTopicBatch,
  generateVideoStandbyFacts,
  testAiConnection,
} from '../../src/shared/aiProvider';
import {
  AI_CONFIG_STORAGE_KEY,
  AI_VIDEO_CACHE_STORAGE_KEY,
  buildVideoCacheKey,
  DEFAULT_AI_CONFIG,
  MAX_VIDEO_CACHE_ENTRIES,
  pickAndRecordVideoStandbyFact,
  type SkiAiConfig,
  upsertVideoAiCacheEntry,
} from '../../src/shared/aiStorage';

function mockAiBrowserApis(opts: { permissionGranted?: boolean } = {}) {
  const localStore: Record<string, unknown> = {};
  const g = globalThis as unknown as { browser?: unknown };
  g.browser = {
    permissions: {
      contains: vi.fn(async () => opts.permissionGranted ?? true),
      request: vi.fn(async () => opts.permissionGranted ?? true),
    },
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
        remove: vi.fn(async (keys: string[]) => {
          for (const k of keys) delete localStore[k];
        }),
      },
    },
  };
  return localStore;
}

describe('aiProvider & aiStorage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as Record<string, unknown>).LanguageModel;
  });

  it('builds certainty-first video/channel prompts and custom topic + tone prompts', () => {
    const topicPrompt = buildTopicBatchPrompt({
      topics: ['Quantum Physics', 'World Cup'],
      customPrompt: 'Highlight surprising math and engineering details.',
    });
    expect(topicPrompt).toContain('Quantum Physics, World Cup');
    expect(topicPrompt).toContain('Highlight surprising math and engineering details.');
    expect(topicPrompt).toContain('6 to 15 words');

    const videoPrompt = buildVideoContextFactsPrompt({
      channelTitle: 'Veritasium',
      videoTitle: 'How Blue LEDs Changed The World',
      customPrompt: 'Emphasize engineering breakthroughs cleanly.',
    });
    expect(videoPrompt).toContain('Veritasium');
    expect(videoPrompt).toContain('How Blue LEDs Changed The World');
    expect(videoPrompt).toContain('Emphasize engineering breakthroughs cleanly.');
    expect(videoPrompt).toContain('100% certain');
  });

  it('calls Gemini API with x-goog-api-key header (never key in URL) and validates lines', async () => {
    mockAiBrowserApis({ permissionGranted: true });
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: [
                      '1. Gallium nitride crystals unlocked bright energy-saving blue LED lighting.',
                      '2. Shuji Nakamura earned a physics Nobel Prize in 2014.',
                      'Too short.',
                    ].join('\n'),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const config: SkiAiConfig = {
      ...DEFAULT_AI_CONFIG,
      provider: 'gemini',
      geminiApiKey: 'AIzaTestSecretKey',
      geminiModel: 'gemini-2.5-flash-lite',
    };

    const facts = await generateVideoStandbyFacts(config, {
      channelTitle: 'Veritasium',
      videoTitle: 'Blue LEDs',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).not.toContain('AIzaTestSecretKey');
    expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('AIzaTestSecretKey');
    expect(facts).toEqual([
      'Gallium nitride crystals unlocked bright energy-saving blue LED lighting.',
      'Shuji Nakamura earned a physics Nobel Prize in 2014.',
    ]);
  });

  it('auto-discovers a live Gemini model on HTTP 404 and persists resolvedModel', async () => {
    const localStore = mockAiBrowserApis({ permissionGranted: true });
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      // 1st call: configured old model returns 404
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'Model not found' } }), { status: 404 }),
      )
      // 2nd call: ListModels discovers live Gemini model
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            models: [
              {
                name: 'models/gemini-embedding-001',
                supportedGenerationMethods: ['embedContent'],
              },
              {
                name: 'models/gemini-3.5-flash-lite',
                supportedGenerationMethods: ['generateContent'],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      // 3rd call: retries generateContent against discovered model cleanly
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { text: 'Saturn rings glitter cleanly across billions of tiny ice particles.' },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    const res = await testAiConnection({
      ...DEFAULT_AI_CONFIG,
      provider: 'gemini',
      geminiApiKey: 'AIzaTestKey',
      geminiModel: 'gemini-2.5-flash-lite',
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(res.ok).toBe(true);
    expect(res.resolvedModel).toBe('gemini-3.5-flash-lite');
    expect(res.sampleLine).toBe('Saturn rings glitter cleanly across billions of tiny ice particles.');
    expect((localStore[AI_CONFIG_STORAGE_KEY] as SkiAiConfig).geminiModel).toBe('gemini-3.5-flash-lite');
  });

  it('maps OpenAI 401/429 responses cleanly and destroys Chrome LanguageModel sessions', async () => {
    mockAiBrowserApis({ permissionGranted: true });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 429 }));

    const openaiConfig: SkiAiConfig = {
      ...DEFAULT_AI_CONFIG,
      provider: 'openai',
      openaiApiKey: 'sk-test-secret',
    };

    await expect(
      generateTopicBatch(openaiConfig, { topics: ['Space'] }),
    ).rejects.toMatchObject({
      code: 'rate_limited',
    } satisfies Partial<AiProviderError>);

    const destroyMock = vi.fn();
    (globalThis as Record<string, unknown>).LanguageModel = {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => ({
        prompt: vi.fn(async () => 'Saturn spins faster than most solar planets every single day.'),
        destroy: destroyMock,
      })),
    };

    const chromeRes = await testAiConnection({ ...DEFAULT_AI_CONFIG, provider: 'chrome' });
    expect(chromeRes.ok).toBe(true);
    expect(chromeRes.sampleLine).toBe('Saturn spins faster than most solar planets every single day.');
    expect(destroyMock).toHaveBeenCalledTimes(1);
  });

  it('enforces 25-video LRU eviction and cycles standby facts without repeating until exhausted', async () => {
    const localStore = mockAiBrowserApis();
    let nowTick = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => {
      nowTick += 100;
      return nowTick;
    });

    for (let i = 1; i <= 27; i += 1) {
      await upsertVideoAiCacheEntry({
        videoKey: `v:vid${i}`,
        channelTitle: `Creator ${i}`,
        videoTitle: `Video ${i}`,
        facts: [
          `Fact one about Creator ${i} inside a crisp sentence.`,
          `Fact two about Creator ${i} inside a crisp sentence.`,
        ],
        shownIndices: [],
        updatedAt: nowTick,
      });
    }

    const storedMap = localStore[AI_VIDEO_CACHE_STORAGE_KEY] as Record<string, unknown>;
    expect(Object.keys(storedMap)).toHaveLength(MAX_VIDEO_CACHE_ENTRIES);
    expect(storedMap['v:vid1']).toBeUndefined();
    expect(storedMap['v:vid2']).toBeUndefined();
    expect(storedMap['v:vid27']).toBeDefined();

    const first = await pickAndRecordVideoStandbyFact('v:vid27');
    const second = await pickAndRecordVideoStandbyFact('v:vid27');
    expect(first?.text).not.toBe(second?.text);

    // Ensure video cache key helper handles videoId and fallback title
    expect(buildVideoCacheKey({ videoId: 'dQw4w9WgXcQ' })).toBe('v:dQw4w9WgXcQ');
    expect(buildVideoCacheKey({ channelKey: '@nasa', videoTitle: 'Artemis Launch' })).toBe(
      't:@nasa|artemis launch',
    );
    expect(AI_CONFIG_STORAGE_KEY).toBe('ski_ai_config');
  });
});

