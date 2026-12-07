import { type CurtainEntry, validateCurtainLine } from './curtainValidator';
import type { SkiSettings } from './settings';

export type AiProviderType = 'offline' | 'chrome' | 'gemini' | 'openai';

export const AI_CONFIG_STORAGE_KEY = 'ski_ai_config';
export const AI_TOPIC_CACHE_STORAGE_KEY = 'ski_ai_cache';
export const AI_VIDEO_CACHE_STORAGE_KEY = 'ski_video_ai_cache';

export const MAX_AI_TOPIC_CACHE_ITEMS = 25;
export const MAX_VIDEO_CACHE_ENTRIES = 25;
export const MAX_VIDEO_STANDBY_FACTS = 10;

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';

export interface SkiAiConfig {
  provider: AiProviderType;
  verified: boolean;
  geminiApiKey: string;
  geminiModel: string;
  openaiApiKey: string;
  openaiModel: string;
  cooldownUntil: number;
  lastError: string;
}

export const DEFAULT_AI_CONFIG: SkiAiConfig = {
  provider: 'offline',
  verified: false,
  geminiApiKey: '',
  geminiModel: DEFAULT_GEMINI_MODEL,
  openaiApiKey: '',
  openaiModel: DEFAULT_OPENAI_MODEL,
  cooldownUntil: 0,
  lastError: '',
};

export interface AiTopicCache {
  signature: string;
  items: CurtainEntry[];
  updatedAt: number;
}

export interface AiVideoCacheEntry {
  videoKey: string;
  channelTitle: string;
  videoTitle: string;
  facts: string[];
  shownIndices: number[];
  updatedAt: number;
}

export type AiVideoCacheMap = Record<string, AiVideoCacheEntry>;

const VALID_PROVIDERS: ReadonlySet<string> = new Set(['offline', 'chrome', 'gemini', 'openai']);

/** Sanitizes persisted AI configuration strictly for browser.storage.local. */
export function validateAiConfig(raw: unknown): SkiAiConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_AI_CONFIG };
  }
  const obj = raw as Record<string, unknown>;
  const provider =
    typeof obj.provider === 'string' && VALID_PROVIDERS.has(obj.provider)
      ? (obj.provider as AiProviderType)
      : 'offline';
  const verified = typeof obj.verified === 'boolean' ? obj.verified : false;
  const geminiApiKey = typeof obj.geminiApiKey === 'string' ? obj.geminiApiKey.trim() : '';
  const geminiModel =
    typeof obj.geminiModel === 'string' && obj.geminiModel.trim().length > 0
      ? obj.geminiModel.trim()
      : DEFAULT_GEMINI_MODEL;
  const openaiApiKey = typeof obj.openaiApiKey === 'string' ? obj.openaiApiKey.trim() : '';
  const openaiModel =
    typeof obj.openaiModel === 'string' && obj.openaiModel.trim().length > 0
      ? obj.openaiModel.trim()
      : DEFAULT_OPENAI_MODEL;
  const cooldownUntil =
    typeof obj.cooldownUntil === 'number' && Number.isFinite(obj.cooldownUntil)
      ? Math.max(0, Math.floor(obj.cooldownUntil))
      : 0;
  const lastError = typeof obj.lastError === 'string' ? obj.lastError.slice(0, 180) : '';

  return {
    provider,
    verified,
    geminiApiKey,
    geminiModel,
    openaiApiKey,
    openaiModel,
    cooldownUntil,
    lastError,
  };
}

/** Returns true when a user has actively connected a non-offline AI backend. */
export function hasConnectedAiProvider(config: SkiAiConfig): boolean {
  if (config.provider === 'chrome') return true;
  if (config.provider === 'gemini') return config.geminiApiKey.trim().length > 0;
  if (config.provider === 'openai') return config.openaiApiKey.trim().length > 0;
  return false;
}

export async function loadAiConfig(): Promise<SkiAiConfig> {
  try {
    const res = await browser.storage.local.get({ [AI_CONFIG_STORAGE_KEY]: DEFAULT_AI_CONFIG });
    return validateAiConfig(res[AI_CONFIG_STORAGE_KEY]);
  } catch {
    return { ...DEFAULT_AI_CONFIG };
  }
}

export async function saveAiConfig(partial: Partial<SkiAiConfig>): Promise<SkiAiConfig> {
  const current = await loadAiConfig();
  const next = validateAiConfig({ ...current, ...partial });
  await browser.storage.local.set({ [AI_CONFIG_STORAGE_KEY]: next });
  return next;
}

export async function clearAiConfigSecrets(): Promise<SkiAiConfig> {
  const next: SkiAiConfig = {
    ...DEFAULT_AI_CONFIG,
    provider: 'offline',
    verified: false,
    geminiApiKey: '',
    openaiApiKey: '',
    cooldownUntil: 0,
    lastError: '',
  };
  await browser.storage.local.set({ [AI_CONFIG_STORAGE_KEY]: next });
  return next;
}

export function buildTopicSignature(
  settings: Pick<
    SkiSettings,
    | 'curtainIntermissionMode'
    | 'curtainTopicMode'
    | 'curtainPresetTopics'
    | 'curtainCustomTopics'
    | 'curtainTopicPrompt'
  >,
): string {
  return JSON.stringify({
    mode: settings.curtainIntermissionMode,
    topicMode: settings.curtainTopicMode,
    presets: [...settings.curtainPresetTopics].sort(),
    customs: settings.curtainCustomTopics.map((topic) => topic.toLowerCase()),
    prompt: settings.curtainTopicPrompt.trim().toLowerCase(),
  });
}

function sanitizeTopicCache(raw: unknown): AiTopicCache | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.signature !== 'string' || !Array.isArray(obj.items)) {
    return null;
  }
  const items: CurtainEntry[] = [];
  for (const rawItem of obj.items) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;
    const text = typeof item.text === 'string' ? validateCurtainLine(item.text) : null;
    if (!text) continue;
    items.push({
      text,
      kind: 'fact',
      topic: typeof item.topic === 'string' ? item.topic : undefined,
      source: 'ai',
    });
    if (items.length >= MAX_AI_TOPIC_CACHE_ITEMS) break;
  }
  return {
    signature: obj.signature,
    items,
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : Date.now(),
  };
}

export async function loadAiTopicCache(): Promise<AiTopicCache | null> {
  try {
    const res = await browser.storage.local.get({ [AI_TOPIC_CACHE_STORAGE_KEY]: null });
    return sanitizeTopicCache(res[AI_TOPIC_CACHE_STORAGE_KEY]);
  } catch {
    return null;
  }
}

export async function saveAiTopicCache(cache: AiTopicCache): Promise<void> {
  const sanitized = sanitizeTopicCache(cache);
  if (!sanitized) return;
  await browser.storage.local.set({ [AI_TOPIC_CACHE_STORAGE_KEY]: sanitized });
}

export function buildVideoCacheKey(info: {
  videoId?: string | null;
  channelKey?: string | null;
  channelTitle?: string | null;
  videoTitle?: string | null;
}): string {
  const videoId = info.videoId?.trim();
  if (videoId) {
    return `v:${videoId.slice(0, 32)}`;
  }
  const channel = (info.channelKey || info.channelTitle || 'unknown')
    .trim()
    .toLowerCase()
    .slice(0, 60);
  const title = (info.videoTitle || '').trim().toLowerCase().slice(0, 120);
  if (!title) {
    return '';
  }
  return `t:${channel}|${title}`;
}

function sanitizeVideoEntry(videoKey: string, raw: unknown): AiVideoCacheEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.facts)) {
    return null;
  }
  const facts: string[] = [];
  for (const candidate of obj.facts) {
    if (typeof candidate !== 'string') continue;
    const cleaned = validateCurtainLine(candidate);
    if (!cleaned) continue;
    facts.push(cleaned);
    if (facts.length >= MAX_VIDEO_STANDBY_FACTS) break;
  }
  if (facts.length === 0) {
    return null;
  }
  const shownSet = new Set<number>();
  if (Array.isArray(obj.shownIndices)) {
    for (const idx of obj.shownIndices) {
      if (typeof idx === 'number' && Number.isInteger(idx) && idx >= 0 && idx < facts.length) {
        shownSet.add(idx);
      }
    }
  }
  return {
    videoKey,
    channelTitle: typeof obj.channelTitle === 'string' ? obj.channelTitle.slice(0, 100) : '',
    videoTitle: typeof obj.videoTitle === 'string' ? obj.videoTitle.slice(0, 160) : '',
    facts,
    shownIndices: [...shownSet],
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : Date.now(),
  };
}

export async function loadVideoAiCacheMap(): Promise<AiVideoCacheMap> {
  try {
    const res = await browser.storage.local.get({ [AI_VIDEO_CACHE_STORAGE_KEY]: {} });
    const rawMap = res[AI_VIDEO_CACHE_STORAGE_KEY];
    if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) {
      return {};
    }
    const clean: AiVideoCacheMap = {};
    for (const [key, value] of Object.entries(rawMap as Record<string, unknown>)) {
      const entry = sanitizeVideoEntry(key, value);
      if (entry) {
        clean[key] = entry;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export async function getVideoAiCacheEntry(videoKey: string): Promise<AiVideoCacheEntry | null> {
  if (!videoKey) return null;
  const map = await loadVideoAiCacheMap();
  return map[videoKey] ?? null;
}

export async function upsertVideoAiCacheEntry(entry: AiVideoCacheEntry): Promise<AiVideoCacheMap> {
  const map = await loadVideoAiCacheMap();
  const clean = sanitizeVideoEntry(entry.videoKey, { ...entry, updatedAt: Date.now() });
  if (!clean) {
    return map;
  }
  map[clean.videoKey] = clean;

  // Evict least-recently-used entries beyond 25 videos
  const sortedEntries = Object.entries(map).sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  const trimmed: AiVideoCacheMap = {};
  for (const [key, value] of sortedEntries.slice(0, MAX_VIDEO_CACHE_ENTRIES)) {
    trimmed[key] = value;
  }

  await browser.storage.local.set({ [AI_VIDEO_CACHE_STORAGE_KEY]: trimmed });
  return trimmed;
}

/**
 * Picks a random unshown fact from a video's standby pool and marks it shown.
 * Resets shownIndices only after all standby facts for that video have been displayed.
 */
export async function pickAndRecordVideoStandbyFact(videoKey: string): Promise<CurtainEntry | null> {
  if (!videoKey) return null;
  const map = await loadVideoAiCacheMap();
  const entry = map[videoKey];
  if (!entry || entry.facts.length === 0) {
    return null;
  }

  let available = entry.facts
    .map((_, idx) => idx)
    .filter((idx) => !entry.shownIndices.includes(idx));

  let nextShownBase = entry.shownIndices;
  if (available.length === 0) {
    available = entry.facts.map((_, idx) => idx);
    nextShownBase = [];
  }

  const chosenIndex = available[Math.floor(Math.random() * available.length)]!;
  const chosenFact = entry.facts[chosenIndex]!;
  map[videoKey] = {
    ...entry,
    shownIndices: [...nextShownBase, chosenIndex],
    updatedAt: Date.now(),
  };

  await browser.storage.local.set({ [AI_VIDEO_CACHE_STORAGE_KEY]: map });
  return {
    text: chosenFact,
    kind: 'fact',
    topic: entry.channelTitle || 'video',
    source: 'video-ai',
  };
}

export async function clearAiCaches(): Promise<void> {
  await browser.storage.local.remove([AI_TOPIC_CACHE_STORAGE_KEY, AI_VIDEO_CACHE_STORAGE_KEY]);
}

