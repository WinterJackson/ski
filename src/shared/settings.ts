/**
 * Typed settings, defaults, validation, and storage helpers.
 * Supports syncing via browser.storage.sync or decoupling a device onto
 * browser.storage.local, plus JSON export/import and creator allowlisting.
 * Stats are stored in chrome.storage.local (device-specific, larger quota).
 */

import {
  type CurtainPresetTopic,
  PRESET_CURTAIN_TOPICS,
} from './curtainValidator';

export type CurtainIntermissionMode = 'off' | 'facts';
export type CurtainTopicMode = 'random' | 'selected';

export const MAX_CURTAIN_CUSTOM_TOPICS = 5;
export const MAX_CURTAIN_TOPIC_PROMPT_LENGTH = 180;
const MAX_CURTAIN_TOPIC_LENGTH = 40;
const VALID_INTERMISSION_MODES: ReadonlySet<string> = new Set(['off', 'facts']);
const VALID_TOPIC_MODES: ReadonlySet<string> = new Set(['random', 'selected']);
const VALID_PRESET_TOPICS: ReadonlySet<string> = new Set(PRESET_CURTAIN_TOPICS.map((t) => t.id));

export const SYNC_PREF_KEY = 'ski_sync_enabled';
export const LOCAL_SETTINGS_KEY = 'ski_local_settings';
export const SETTINGS_EXPORT_SCHEMA = 'ski-settings-v1';
const MAX_ALLOWLISTED_CHANNELS = 200;

export interface SkiSettings {
  [key: string]: unknown;
  /** Master switch — whether the extension is enabled or paused */
  enabled: boolean;
  /** The key code (event.code) that triggers the skip */
  keyCode: string;
  /** Whether Ctrl must be held */
  ctrlKey: boolean;
  /** Whether Alt must be held */
  altKey: boolean;
  /** Whether Shift must be held */
  shiftKey: boolean;
  /** Whether Meta (Cmd/Win) must be held */
  metaKey: boolean;
  /** Show a toast notification after a successful skip */
  showToast: boolean;
  /** Enable opt-in auto-skip mode */
  autoSkip: boolean;
  /** Number of successful skips (stored in local, not sync) */
  skipCount: number;
  /** Whether the donation prompt has been permanently dismissed */
  donationDismissed: boolean;
  /** Timestamp of temporary donation dismissal (Maybe Later) */
  donationSnoozedUntil: number;
  /** Track video titles in recent activity (opt-in, default off) */
  trackHistory: boolean;
  /** Whether auto-skip has been configured (first-run detection done) */
  autoSkipConfigured: boolean;
  /** Automatically mute audio while an ad is playing and restore afterward */
  muteAds: boolean;
  /** Subtly or opaquely dim the ad player container while keeping the Skip button visible */
  dimAds: boolean;
  /** Opacity percentage (10-100) for the black ad player curtain (100 = solid black) */
  dimOpacity: number;
  /** Creator channel identifiers/handles where ad skipping, muting & dimming pause */
  allowlistedChannels: string[];
  /** Automatically click YouTube's "Video paused. Continue watching?" idle prompt */
  autoDismissPausePrompt: boolean;
  /** What content to show centered inside the blackout curtain */
  curtainIntermissionMode: CurtainIntermissionMode;
  /** Choose random broad topics or user-preferred preset/custom topics */
  curtainTopicMode: CurtainTopicMode;
  /** Selected preset categories when curtainTopicMode is 'selected' */
  curtainPresetTopics: CurtainPresetTopic[];
  /** Custom user-typed topics for AI generation (up to 5) */
  curtainCustomTopics: string[];
  /** Optional free-form topic details & tone prompt applied to AI topic and video facts */
  curtainTopicPrompt: string;
  /** Opt-in: after AI is connected, fetch standby channel/video facts for mid-roll pods */
  curtainVideoContextEnabled: boolean;
}

/** A single skip event recorded in the recent activity log */
export interface RecentSkip {
  /** Video title at the time of skip */
  title: string;
  /** Unix timestamp (Date.now()) */
  timestamp: number;
  /** How the skip was triggered */
  method: 'manual' | 'auto';
}

/** Stats stored in chrome.storage.local */
export interface SkiStats {
  [key: string]: unknown;
  skipCount: number;
  autoSkipCount: number;
  manualSkipCount: number;
  /** Date string → count, e.g. { "2026-11-24": 5 } */
  dailySkips: Record<string, number>;
  /** Last 50 skip events (only populated when trackHistory is on) */
  recentSkips: RecentSkip[];
}

/** Default stats shape */
export const DEFAULT_STATS: SkiStats = {
  skipCount: 0,
  autoSkipCount: 0,
  manualSkipCount: 0,
  dailySkips: {},
  recentSkips: [],
};

/** Average ad duration estimate in seconds (used for "time saved" calculation) */
export const AVG_AD_DURATION_SECONDS = 15;

/** Maximum recent skip entries to keep */
const MAX_RECENT_SKIPS = 50;

/** Days of daily skip data to retain */
const DAILY_SKIPS_RETENTION_DAYS = 90;

/** Default settings — Tab key (not a YouTube shortcut, no conflicts) */
export const DEFAULT_SETTINGS: SkiSettings = {
  enabled: true,
  keyCode: 'Tab',
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  showToast: true,
  autoSkip: false,
  skipCount: 0,
  donationDismissed: false,
  donationSnoozedUntil: 0,
  trackHistory: false,
  autoSkipConfigured: false,
  muteAds: true,
  dimAds: false,
  dimOpacity: 100,
  allowlistedChannels: [],
  autoDismissPausePrompt: false,
  curtainIntermissionMode: 'off',
  curtainTopicMode: 'random',
  curtainPresetTopics: [],
  curtainCustomTopics: [],
  curtainTopicPrompt: '',
  curtainVideoContextEnabled: false,
};

/** YouTube's own keyboard shortcuts — warn on conflict */
export const YOUTUBE_SHORTCUTS: ReadonlySet<string> = new Set([
  'KeyK',     // play/pause
  'KeyJ',     // rewind 10s
  'KeyL',     // forward 10s
  'KeyF',     // fullscreen
  'KeyM',     // mute
  'KeyC',     // captions
  'KeyT',     // theater mode
  'KeyI',     // mini player
  'Space',    // play/pause
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Digit0', 'Digit1', 'Digit2', 'Digit3', 'Digit4',
  'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9',
  'Home',
  'End',
  'Comma',    // decrease playback speed
  'Period',   // increase playback speed
]);

/**
 * Check if a key combo conflicts with YouTube shortcuts.
 * Only bare keys (no modifiers) conflict with YouTube.
 */
export function hasYouTubeConflict(settings: SkiSettings): boolean {
  const hasModifier = settings.ctrlKey || settings.altKey || settings.shiftKey || settings.metaKey;
  if (hasModifier) return false;
  return YOUTUBE_SHORTCUTS.has(settings.keyCode);
}

/**
 * Normalize a YouTube channel URL, path, @handle, or display name into a
 * canonical lowercase identifier (`@handle`, `channel/uc...`, `c/...`, `user/...`, or name).
 */
export function normalizeChannelKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  let candidate = trimmed;
  try {
    if (/^https?:\/\//i.test(candidate)) {
      candidate = new URL(candidate).pathname;
    }
  } catch {
    // Not a full URL — treat as handle/path/name below
  }

  // Strip query/hash fragments and leading slashes
  candidate = candidate.split(/[?#]/)[0]?.trim() ?? '';

  const handleMatch = candidate.match(/(?:^|\/)(@[^\s/?#&]+)/i);
  if (handleMatch?.[1]) {
    return handleMatch[1].toLowerCase();
  }

  const channelMatch = candidate.match(/(?:^|\/)(channel\/[a-z0-9_-]+)/i);
  if (channelMatch?.[1]) {
    return channelMatch[1].toLowerCase();
  }

  const legacyMatch = candidate.match(/(?:^|\/)((?:c|user)\/[^/]+)/i);
  if (legacyMatch?.[1]) {
    return legacyMatch[1].toLowerCase();
  }

  return candidate.replace(/^\/+/, '').replace(/\/+$/, '').toLowerCase();
}

/** Format a stored channel key concisely for display in Popup/Options */
export function formatChannelDisplay(key: string): string {
  if (!key) return '';
  if (key.startsWith('@')) return key;
  if (key.startsWith('channel/')) return `ID: ${key.slice('channel/'.length)}`;
  if (key.startsWith('c/') || key.startsWith('user/')) return key.slice(key.indexOf('/') + 1);
  return key;
}

/** Check whether a channel key or display name is currently allowlisted */
export function isChannelAllowlisted(
  channelKeyOrName: string | null | undefined,
  allowlistedChannels: readonly string[],
): boolean {
  if (!channelKeyOrName || allowlistedChannels.length === 0) return false;
  const normalized = normalizeChannelKey(channelKeyOrName);
  if (!normalized) return false;
  return allowlistedChannels.some(entry => normalizeChannelKey(entry) === normalized);
}

/** Sanitize, normalize, deduplicate, and cap allowlisted channels */
export function sanitizeAllowlistedChannels(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const normalized = normalizeChannelKey(item);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
    if (out.length >= MAX_ALLOWLISTED_CHANNELS) break;
  }
  return out;
}

/** Sanitize preset curtain categories to recognized unique IDs. */
export function sanitizeCurtainPresetTopics(raw: unknown): CurtainPresetTopic[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: CurtainPresetTopic[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const normalized = item.trim().toLowerCase();
    if (!VALID_PRESET_TOPICS.has(normalized) || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized as CurtainPresetTopic);
  }
  return out;
}

/** Sanitize up to 5 user-typed custom topics (short plain text, deduplicated). */
export function sanitizeCurtainCustomTopics(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = item
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/[<>`"{}]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_CURTAIN_TOPIC_LENGTH)
      .trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= MAX_CURTAIN_CUSTOM_TOPICS) break;
  }
  return out;
}

/** Sanitize optional extra topic/tone prompt instructions (plain text, up to 180 chars). */
export function sanitizeCurtainTopicPrompt(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[<>`{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CURTAIN_TOPIC_PROMPT_LENGTH)
    .trim();
}

/** Validate that settings have sane values */
export function validateSettings(settings: Partial<SkiSettings>): SkiSettings {
  return {
    enabled: typeof settings.enabled === 'boolean' ? settings.enabled : DEFAULT_SETTINGS.enabled,
    keyCode: typeof settings.keyCode === 'string' && settings.keyCode.length > 0
      ? settings.keyCode
      : DEFAULT_SETTINGS.keyCode,
    ctrlKey: typeof settings.ctrlKey === 'boolean' ? settings.ctrlKey : DEFAULT_SETTINGS.ctrlKey,
    altKey: typeof settings.altKey === 'boolean' ? settings.altKey : DEFAULT_SETTINGS.altKey,
    shiftKey: typeof settings.shiftKey === 'boolean' ? settings.shiftKey : DEFAULT_SETTINGS.shiftKey,
    metaKey: typeof settings.metaKey === 'boolean' ? settings.metaKey : DEFAULT_SETTINGS.metaKey,
    showToast: typeof settings.showToast === 'boolean' ? settings.showToast : DEFAULT_SETTINGS.showToast,
    autoSkip: typeof settings.autoSkip === 'boolean' ? settings.autoSkip : DEFAULT_SETTINGS.autoSkip,
    skipCount: typeof settings.skipCount === 'number' && settings.skipCount >= 0
      ? Math.floor(settings.skipCount)
      : DEFAULT_SETTINGS.skipCount,
    donationDismissed: typeof settings.donationDismissed === 'boolean'
      ? settings.donationDismissed
      : DEFAULT_SETTINGS.donationDismissed,
    donationSnoozedUntil: typeof settings.donationSnoozedUntil === 'number'
      ? settings.donationSnoozedUntil
      : DEFAULT_SETTINGS.donationSnoozedUntil,
    trackHistory: typeof settings.trackHistory === 'boolean'
      ? settings.trackHistory
      : DEFAULT_SETTINGS.trackHistory,
    autoSkipConfigured: typeof settings.autoSkipConfigured === 'boolean'
      ? settings.autoSkipConfigured
      : DEFAULT_SETTINGS.autoSkipConfigured,
    muteAds: typeof settings.muteAds === 'boolean'
      ? settings.muteAds
      : DEFAULT_SETTINGS.muteAds,
    dimAds: typeof settings.dimAds === 'boolean'
      ? settings.dimAds
      : DEFAULT_SETTINGS.dimAds,
    dimOpacity:
      typeof settings.dimOpacity === 'number' && Number.isFinite(settings.dimOpacity)
        ? Math.min(100, Math.max(10, Math.round(settings.dimOpacity)))
        : DEFAULT_SETTINGS.dimOpacity,
    allowlistedChannels: sanitizeAllowlistedChannels(settings.allowlistedChannels),
    autoDismissPausePrompt: typeof settings.autoDismissPausePrompt === 'boolean'
      ? settings.autoDismissPausePrompt
      : DEFAULT_SETTINGS.autoDismissPausePrompt,
    curtainIntermissionMode:
      typeof settings.curtainIntermissionMode === 'string' &&
      VALID_INTERMISSION_MODES.has(settings.curtainIntermissionMode)
        ? (settings.curtainIntermissionMode as CurtainIntermissionMode)
        : settings.curtainIntermissionMode === ('jokes' as unknown) ||
            settings.curtainIntermissionMode === ('mixed' as unknown)
          ? 'facts'
          : DEFAULT_SETTINGS.curtainIntermissionMode,
    curtainTopicMode:
      typeof settings.curtainTopicMode === 'string' &&
      VALID_TOPIC_MODES.has(settings.curtainTopicMode)
        ? (settings.curtainTopicMode as CurtainTopicMode)
        : DEFAULT_SETTINGS.curtainTopicMode,
    curtainPresetTopics: sanitizeCurtainPresetTopics(settings.curtainPresetTopics),
    curtainCustomTopics: sanitizeCurtainCustomTopics(settings.curtainCustomTopics),
    curtainTopicPrompt: sanitizeCurtainTopicPrompt(settings.curtainTopicPrompt),
    curtainVideoContextEnabled:
      typeof settings.curtainVideoContextEnabled === 'boolean'
        ? settings.curtainVideoContextEnabled
        : DEFAULT_SETTINGS.curtainVideoContextEnabled,
  };
}

/** Check whether this device is syncing settings via chrome.storage.sync */
export async function isSyncEnabled(): Promise<boolean> {
  try {
    const res = await browser.storage.local.get({ [SYNC_PREF_KEY]: true });
    return typeof res[SYNC_PREF_KEY] === 'boolean' ? res[SYNC_PREF_KEY] : true;
  } catch {
    return true;
  }
}

/** Load settings from active storage backend (sync or device-local fallback) */
export async function loadSettings(): Promise<SkiSettings> {
  try {
    const syncOn = await isSyncEnabled();
    if (syncOn) {
      const stored = await browser.storage.sync.get(DEFAULT_SETTINGS);
      return validateSettings(stored as Partial<SkiSettings>);
    }

    const local = await browser.storage.local.get(LOCAL_SETTINGS_KEY);
    const storedLocal = local[LOCAL_SETTINGS_KEY];
    if (storedLocal && typeof storedLocal === 'object' && !Array.isArray(storedLocal)) {
      return validateSettings(storedLocal as Partial<SkiSettings>);
    }
    return { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** Save settings to the active storage backend (sync or device-local fallback) */
export async function saveSettings(settings: Partial<SkiSettings>): Promise<void> {
  const sanitizedPatch: Partial<SkiSettings> = { ...settings };
  if ('allowlistedChannels' in sanitizedPatch) {
    sanitizedPatch.allowlistedChannels = sanitizeAllowlistedChannels(
      sanitizedPatch.allowlistedChannels,
    );
  }

  const syncOn = await isSyncEnabled();
  if (syncOn) {
    await browser.storage.sync.set(sanitizedPatch);
    return;
  }

  const current = await loadSettings();
  const merged = validateSettings({ ...current, ...sanitizedPatch });
  await browser.storage.local.set({ [LOCAL_SETTINGS_KEY]: merged });
}

/**
 * Enable or disable cross-device setting sync for THIS device.
 * - Turning Sync OFF snapshots current settings into `browser.storage.local` so this device operates independently.
 * - Turning Sync ON switches back to `browser.storage.sync` and returns the synced settings.
 */
export async function setSyncEnabled(enabled: boolean): Promise<SkiSettings> {
  if (!enabled) {
    const current = await loadSettings();
    await browser.storage.local.set({
      [SYNC_PREF_KEY]: false,
      [LOCAL_SETTINGS_KEY]: current,
    });
    return current;
  }

  await browser.storage.local.set({ [SYNC_PREF_KEY]: true });
  return loadSettings();
}

/** Subscribe to effective settings changes across both sync and local device profiles */
export function subscribeSettingsChanges(
  onChange: (settings: SkiSettings) => void,
): () => void {
  const listener = async (
    changes: Record<string, { newValue?: unknown }>,
    areaName: string,
  ) => {
    if (areaName === 'sync') {
      const hasKnownKey = Object.keys(changes).some(k => k in DEFAULT_SETTINGS);
      if (!hasKnownKey) return;
      if (!(await isSyncEnabled())) return;
      onChange(await loadSettings());
      return;
    }

    if (
      areaName === 'local' &&
      (LOCAL_SETTINGS_KEY in changes || SYNC_PREF_KEY in changes)
    ) {
      onChange(await loadSettings());
    }
  };

  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}

/** Serialize settings into a versioned JSON backup string */
export function serializeSettingsExport(settings: SkiSettings): string {
  return JSON.stringify(
    {
      schema: SETTINGS_EXPORT_SCHEMA,
      exportedAt: new Date().toISOString(),
      settings: validateSettings(settings),
    },
    null,
    2,
  );
}

/** Parse and strictly validate an imported settings JSON string */
export function parseImportedSettings(jsonText: string): SkiSettings {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Invalid JSON file. Please select a valid Ski settings backup.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid backup format: expected a JSON object.');
  }

  const obj = parsed as Record<string, unknown>;
  if ('schema' in obj && obj.schema !== SETTINGS_EXPORT_SCHEMA) {
    throw new Error(`Unsupported backup schema: ${String(obj.schema)}.`);
  }

  const rawSettings =
    'settings' in obj && obj.settings && typeof obj.settings === 'object' && !Array.isArray(obj.settings)
      ? (obj.settings as Record<string, unknown>)
      : obj;

  const knownKeys = Object.keys(rawSettings).filter(k => k in DEFAULT_SETTINGS);
  if (knownKeys.length === 0) {
    throw new Error('Backup contains no recognized Ski Extension settings.');
  }

  for (const key of knownKeys) {
    const value = rawSettings[key];
    const defaultVal = DEFAULT_SETTINGS[key];
    if (typeof defaultVal === 'boolean' && typeof value !== 'boolean') {
      throw new Error(`Invalid value for "${key}": expected boolean.`);
    }
    if (typeof defaultVal === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) {
      throw new Error(`Invalid value for "${key}": expected number.`);
    }
    if (typeof defaultVal === 'string') {
      if (typeof value !== 'string') {
        throw new Error(`Invalid value for "${key}": expected string.`);
      }
      if (key !== 'curtainTopicPrompt' && value.trim().length === 0) {
        throw new Error(`Invalid value for "${key}": expected non-empty string.`);
      }
    }
    if (key === 'curtainIntermissionMode' && !VALID_INTERMISSION_MODES.has(String(value))) {
      throw new Error('Invalid value for "curtainIntermissionMode": unsupported mode.');
    }
    if (key === 'curtainTopicMode' && !VALID_TOPIC_MODES.has(String(value))) {
      throw new Error('Invalid value for "curtainTopicMode": unsupported mode.');
    }
    if (Array.isArray(defaultVal) && !Array.isArray(value)) {
      throw new Error(`Invalid value for "${key}": expected list.`);
    }
  }

  return validateSettings(rawSettings as Partial<SkiSettings>);
}

/** Increment the skip counter (stored locally) — DEPRECATED, use recordSkip */
export async function incrementSkipCount(): Promise<number> {
  try {
    const result = await browser.storage.local.get({ skipCount: 0 });
    const newCount = (result.skipCount as number) + 1;
    await browser.storage.local.set({ skipCount: newCount });
    return newCount;
  } catch {
    return 0;
  }
}

/**
 * Promise queue to serialize recordSkip calls.
 * Prevents TOCTOU race conditions when two skips happen near-simultaneously
 * (e.g., rapid consecutive ads). Each read-modify-write completes before
 * the next one starts.
 */
let recordQueue: Promise<void> = Promise.resolve();

/**
 * Record a skip event with full stats tracking.
 * Updates all counters, daily breakdown, and optionally the recent activity log.
 *
 * Calls are serialized via a promise queue to prevent race conditions
 * where two near-simultaneous calls could read the same old value and
 * lose an increment.
 *
 * @param method  — 'manual' (hotkey) or 'auto' (auto-skip)
 * @param videoTitle — the video title (only stored if trackHistory is enabled)
 */
export async function recordSkip(
  method: 'manual' | 'auto',
  videoTitle?: string,
): Promise<void> {
  // Chain onto the queue — each call waits for the previous one to finish
  const thisCall = recordQueue.then(() => recordSkipInner(method, videoTitle));
  recordQueue = thisCall.catch(() => { /* keep the chain alive on errors */ });
  return thisCall;
}

/** Internal implementation — always called serially via the queue above */
async function recordSkipInner(
  method: 'manual' | 'auto',
  videoTitle?: string,
): Promise<void> {
  try {
    const result = await browser.storage.local.get(DEFAULT_STATS);

    const skipCount = ((result.skipCount as number) ?? 0) + 1;
    const autoSkipCount =
      ((result.autoSkipCount as number) ?? 0) + (method === 'auto' ? 1 : 0);
    const manualSkipCount =
      ((result.manualSkipCount as number) ?? 0) + (method === 'manual' ? 1 : 0);

    // Daily breakdown
    const today = new Date().toISOString().slice(0, 10);
    const dailySkips = { ...((result.dailySkips as Record<string, number>) ?? {}) };
    dailySkips[today] = (dailySkips[today] ?? 0) + 1;

    // Prune old daily entries (keep last N days)
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - DAILY_SKIPS_RETENTION_DAYS);
    const cutoffStr = cutoff.toISOString().slice(0, 10);
    for (const key of Object.keys(dailySkips)) {
      if (key < cutoffStr) delete dailySkips[key];
    }

    const updates: Record<string, unknown> = {
      skipCount,
      autoSkipCount,
      manualSkipCount,
      dailySkips,
    };

    // Recent activity log (opt-in)
    if (videoTitle) {
      const recentSkips = [...((result.recentSkips as RecentSkip[]) ?? [])];
      recentSkips.unshift({
        title: videoTitle,
        timestamp: Date.now(),
        method,
      });
      if (recentSkips.length > MAX_RECENT_SKIPS) {
        recentSkips.length = MAX_RECENT_SKIPS;
      }
      updates.recentSkips = recentSkips;
    }

    await browser.storage.local.set(updates);
  } catch (err) {
    console.warn('[Ski] Failed to record skip stats:', err);
  }
}

/** Load all stats from local storage */
export async function loadStats(): Promise<SkiStats> {
  try {
    const result = await browser.storage.local.get(DEFAULT_STATS);
    return {
      skipCount: (result.skipCount as number) ?? 0,
      autoSkipCount: (result.autoSkipCount as number) ?? 0,
      manualSkipCount: (result.manualSkipCount as number) ?? 0,
      dailySkips: (result.dailySkips as Record<string, number>) ?? {},
      recentSkips: (result.recentSkips as RecentSkip[]) ?? [],
    };
  } catch {
    return { ...DEFAULT_STATS };
  }
}

/** Clear the recent activity history */
export async function clearRecentSkips(): Promise<void> {
  await browser.storage.local.set({ recentSkips: [] });
}

/**
 * Get the skip count for today.
 */
export function getSkipsToday(stats: SkiStats): number {
  const today = new Date().toISOString().slice(0, 10);
  return stats.dailySkips[today] ?? 0;
}

/**
 * Get the skip count for the last 7 days.
 */
export function getSkipsThisWeek(stats: SkiStats): number {
  const now = new Date();
  let total = 0;
  for (let i = 0; i < 7; i++) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    total += stats.dailySkips[key] ?? 0;
  }
  return total;
}

/**
 * Format seconds into a human-readable string.
 * e.g., 90 → "1m 30s", 3661 → "1h 1m", 86400 → "1d"
 *
 * Tiers: seconds → minutes → hours → days
 * Each tier shows at most two units for readability (e.g., "1h 2m" not "1h 2m 30s").
 */
export function formatTimeSaved(totalSkips: number): string {
  const seconds = totalSkips * AVG_AD_DURATION_SECONDS;
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    const remaining = seconds % 60;
    return remaining > 0 ? `${minutes}m ${remaining}s` : `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const remainingMinutes = minutes % 60;
    return remainingMinutes > 0 ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  const remainingHours = hours % 24;
  return remainingHours > 0 ? `${days}d ${remainingHours}h` : `${days}d`;
}

