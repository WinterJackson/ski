/**
 * Unit tests for settings module.
 */
import { describe, it, expect, afterEach } from 'vitest';
import {
  validateSettings,
  hasYouTubeConflict,
  formatTimeSaved,
  getSkipsToday,
  getSkipsThisWeek,
  normalizeChannelKey,
  isChannelAllowlisted,
  serializeSettingsExport,
  parseImportedSettings,
  isSyncEnabled,
  setSyncEnabled,
  loadSettings,
  saveSettings,
  SYNC_PREF_KEY,
  LOCAL_SETTINGS_KEY,
  DEFAULT_SETTINGS,
  DEFAULT_STATS,
  type SkiSettings,
  type SkiStats,
} from '../../src/shared/settings';

describe('validateSettings', () => {
  it('returns defaults for empty input', () => {
    const result = validateSettings({});
    expect(result).toEqual(DEFAULT_SETTINGS);
  });

  it('preserves valid values', () => {
    const input: Partial<SkiSettings> = {
      keyCode: 'KeyS',
      ctrlKey: true,
      showToast: false,
    };
    const result = validateSettings(input);
    expect(result.keyCode).toBe('KeyS');
    expect(result.ctrlKey).toBe(true);
    expect(result.showToast).toBe(false);
    // Defaults for unspecified
    expect(result.enabled).toBe(true);
    expect(result.altKey).toBe(false);
    expect(result.autoSkip).toBe(false);
  });

  it('preserves enabled: false when toggled off', () => {
    const result = validateSettings({ enabled: false });
    expect(result.enabled).toBe(false);
  });

  it('rejects invalid types and falls back to defaults', () => {
    const result = validateSettings({
      keyCode: 123 as unknown as string,
      ctrlKey: 'yes' as unknown as boolean,
      skipCount: -5,
    });
    expect(result.keyCode).toBe(DEFAULT_SETTINGS.keyCode);
    expect(result.ctrlKey).toBe(DEFAULT_SETTINGS.ctrlKey);
    expect(result.skipCount).toBe(DEFAULT_SETTINGS.skipCount);
  });

  it('rejects empty keyCode', () => {
    const result = validateSettings({ keyCode: '' });
    expect(result.keyCode).toBe(DEFAULT_SETTINGS.keyCode);
  });

  it('floors skipCount', () => {
    const result = validateSettings({ skipCount: 10.7 });
    expect(result.skipCount).toBe(10);
  });

  it('validates trackHistory boolean', () => {
    const result = validateSettings({ trackHistory: true });
    expect(result.trackHistory).toBe(true);

    const defaultResult = validateSettings({});
    expect(defaultResult.trackHistory).toBe(false);
  });

  it('defaults dimOpacity to 100 and clamps/validates custom opacity values', () => {
    expect(validateSettings({}).dimOpacity).toBe(100);
    expect(validateSettings({ dimOpacity: 75 }).dimOpacity).toBe(75);
    expect(validateSettings({ dimOpacity: 0 }).dimOpacity).toBe(10);
    expect(validateSettings({ dimOpacity: 150 }).dimOpacity).toBe(100);
    expect(validateSettings({ dimOpacity: 62.6 }).dimOpacity).toBe(63);
    expect(validateSettings({ dimOpacity: Number.NaN }).dimOpacity).toBe(100);
  });
});

describe('hasYouTubeConflict', () => {
  it('detects conflict for bare YouTube shortcut', () => {
    const settings = { ...DEFAULT_SETTINGS, keyCode: 'KeyK' };
    expect(hasYouTubeConflict(settings)).toBe(true);
  });

  it('no conflict when modifier is used', () => {
    const settings = { ...DEFAULT_SETTINGS, keyCode: 'KeyK', ctrlKey: true };
    expect(hasYouTubeConflict(settings)).toBe(false);
  });

  it('no conflict for non-YouTube key', () => {
    const settings = { ...DEFAULT_SETTINGS, keyCode: 'Tab' };
    // Tab is NOT a YouTube shortcut, so there's no conflict
    expect(hasYouTubeConflict(settings)).toBe(false);
  });

  it('detects conflict for Space', () => {
    const settings = { ...DEFAULT_SETTINGS, keyCode: 'Space' };
    expect(hasYouTubeConflict(settings)).toBe(true);
  });
});

describe('formatTimeSaved', () => {
  it('formats seconds for small counts', () => {
    expect(formatTimeSaved(0)).toBe('0s');
    expect(formatTimeSaved(1)).toBe('15s');
    expect(formatTimeSaved(3)).toBe('45s');
  });

  it('formats minutes for medium counts', () => {
    expect(formatTimeSaved(4)).toBe('1m');       // 60s
    expect(formatTimeSaved(8)).toBe('2m');       // 120s
    expect(formatTimeSaved(10)).toBe('2m 30s');  // 150s
  });

  it('formats hours for large counts', () => {
    expect(formatTimeSaved(240)).toBe('1h');      // 3600s
    expect(formatTimeSaved(480)).toBe('2h');      // 7200s
    expect(formatTimeSaved(250)).toBe('1h 2m');   // 3750s
  });

  it('formats days for very large counts', () => {
    expect(formatTimeSaved(5760)).toBe('1d');       // 86400s = 24h
    expect(formatTimeSaved(6000)).toBe('1d 1h');    // 90000s = 25h
    expect(formatTimeSaved(11520)).toBe('2d');      // 172800s = 48h
    expect(formatTimeSaved(12000)).toBe('2d 2h');   // 180000s = 50h
  });
});

describe('getSkipsToday', () => {
  it('returns count for today', () => {
    const today = new Date().toISOString().slice(0, 10);
    const stats: SkiStats = {
      ...DEFAULT_STATS,
      dailySkips: { [today]: 7 },
    };
    expect(getSkipsToday(stats)).toBe(7);
  });

  it('returns 0 when no data for today', () => {
    const stats: SkiStats = {
      ...DEFAULT_STATS,
      dailySkips: { '2020-01-01': 5 },
    };
    expect(getSkipsToday(stats)).toBe(0);
  });
});

describe('getSkipsThisWeek', () => {
  it('sums the last 7 days', () => {
    const dailySkips: Record<string, number> = {};
    const now = new Date();
    for (let i = 0; i < 7; i++) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      dailySkips[d.toISOString().slice(0, 10)] = 2;
    }
    // Add an old entry that should NOT be counted
    dailySkips['2020-01-01'] = 100;

    const stats: SkiStats = { ...DEFAULT_STATS, dailySkips };
    expect(getSkipsThisWeek(stats)).toBe(14); // 7 × 2
  });

  it('returns 0 for empty dailySkips', () => {
    expect(getSkipsThisWeek({ ...DEFAULT_STATS })).toBe(0);
  });
});

describe('creator allowlist, backup export/import, and per-device sync toggle', () => {
  const originalBrowser = (globalThis as Record<string, unknown>).browser;

  afterEach(() => {
    (globalThis as Record<string, unknown>).browser = originalBrowser;
  });

  function installStorageMock(
    syncSeed: Record<string, unknown> = {},
    localSeed: Record<string, unknown> = {},
  ) {
    const syncStore: Record<string, unknown> = { ...syncSeed };
    const localStore: Record<string, unknown> = { ...localSeed };
    const listeners = new Set<(changes: Record<string, { newValue?: unknown }>, area: string) => void>();

    (globalThis as Record<string, unknown>).browser = {
      storage: {
        sync: {
          get: async (defaults: Record<string, unknown>) => ({ ...defaults, ...syncStore }),
          set: async (patch: Record<string, unknown>) => {
            Object.assign(syncStore, patch);
          },
        },
        local: {
          get: async (defaults: string | Record<string, unknown>) => {
            if (typeof defaults === 'string') {
              return defaults in localStore ? { [defaults]: localStore[defaults] } : {};
            }
            return { ...defaults, ...localStore };
          },
          set: async (patch: Record<string, unknown>) => {
            Object.assign(localStore, patch);
          },
        },
        onChanged: {
          addListener: (fn: (changes: Record<string, { newValue?: unknown }>, area: string) => void) =>
            listeners.add(fn),
          removeListener: (fn: (changes: Record<string, { newValue?: unknown }>, area: string) => void) =>
            listeners.delete(fn),
        },
      },
    };

    return { syncStore, localStore };
  }

  it('normalizes handles, URLs, and channel IDs and matches allowlisted creators', () => {
    expect(normalizeChannelKey('https://www.youtube.com/@Veritasium/videos')).toBe('@veritasium');
    expect(normalizeChannelKey('/channel/UC_x5XG1OV2P6uZZ5FSM9Ttw')).toBe(
      'channel/uc_x5xg1ov2p6uzz5fsm9ttw',
    );
    expect(normalizeChannelKey('  @MKBHD  ')).toBe('@mkbhd');

    const validated = validateSettings({
      allowlistedChannels: ['https://www.youtube.com/@MKBHD', '@mkbhd', '', '@veritasium'],
      autoDismissPausePrompt: true,
    });
    expect(validated.allowlistedChannels).toEqual(['@mkbhd', '@veritasium']);
    expect(validated.autoDismissPausePrompt).toBe(true);
    expect(isChannelAllowlisted('https://m.youtube.com/@MKBHD', validated.allowlistedChannels)).toBe(true);
    expect(isChannelAllowlisted('@other', validated.allowlistedChannels)).toBe(false);
  });

  it('serializes and validates JSON settings export & import safely', () => {
    const original: SkiSettings = {
      ...DEFAULT_SETTINGS,
      keyCode: 'KeyX',
      autoSkip: true,
      dimAds: true,
      dimOpacity: 70,
      allowlistedChannels: ['@3blue1brown', '@veritasium'],
      autoDismissPausePrompt: true,
    };

    const json = serializeSettingsExport(original);
    const parsed = parseImportedSettings(json);

    expect(parsed.keyCode).toBe('KeyX');
    expect(parsed.autoSkip).toBe(true);
    expect(parsed.dimAds).toBe(true);
    expect(parsed.dimOpacity).toBe(70);
    expect(parsed.allowlistedChannels).toEqual(['@3blue1brown', '@veritasium']);
    expect(parsed.autoDismissPausePrompt).toBe(true);

    expect(() => parseImportedSettings('not json')).toThrow(/Invalid JSON/i);
    expect(() => parseImportedSettings('{}')).toThrow(/no recognized/i);
    expect(() => parseImportedSettings(JSON.stringify({ enabled: 'yes' }))).toThrow(/expected boolean/i);
    expect(() => parseImportedSettings(JSON.stringify({ schema: 'other-v9', settings: original }))).toThrow(
      /Unsupported backup schema/i,
    );
  });

  it('decouples device settings into storage.local when cross-device Sync is disabled', async () => {
    const { syncStore, localStore } = installStorageMock({
      ...DEFAULT_SETTINGS,
      autoSkip: false,
      keyCode: 'Tab',
    });

    expect(await isSyncEnabled()).toBe(true);
    expect((await loadSettings()).autoSkip).toBe(false);

    // Disable cross-device sync -> snapshots into LOCAL_SETTINGS_KEY
    await setSyncEnabled(false);
    expect(await isSyncEnabled()).toBe(false);
    expect(localStore[SYNC_PREF_KEY]).toBe(false);
    expect(localStore[LOCAL_SETTINGS_KEY]).toBeTruthy();

    // Edits in device-local mode must NOT mutate syncStore
    await saveSettings({ autoSkip: true, dimAds: true, keyCode: 'KeyS' });
    expect(syncStore.autoSkip).toBe(false);
    expect(syncStore.keyCode).toBe('Tab');

    const localLoaded = await loadSettings();
    expect(localLoaded.autoSkip).toBe(true);
    expect(localLoaded.dimAds).toBe(true);
    expect(localLoaded.keyCode).toBe('KeyS');

    // Re-enabling sync returns to syncStore settings
    await setSyncEnabled(true);
    expect((await loadSettings()).keyCode).toBe('Tab');
  });

  it('validates and exports/imports curtain intermission settings without AI secrets', () => {
    const validated = validateSettings({
      curtainIntermissionMode: 'facts',
      curtainTopicMode: 'selected',
      curtainPresetTopics: ['science', 'space', 'not-a-topic' as never, 'science'],
      curtainCustomTopics: ['  Quantum\nComputing  ', 'Jazz Guitar', 'A', 'B', 'C', 'D-dropped'],
      curtainTopicPrompt: '  Focus on 90s probes\n<keep crisp engineering>  ',
      curtainVideoContextEnabled: true,
    });

    expect(validated.curtainIntermissionMode).toBe('facts');
    expect(validated.curtainTopicMode).toBe('selected');
    expect(validated.curtainPresetTopics).toEqual(['science', 'space']);
    expect(validated.curtainCustomTopics).toEqual(['Quantum Computing', 'Jazz Guitar', 'A', 'B', 'C']);
    expect(validated.curtainTopicPrompt).toBe('Focus on 90s probes keep crisp engineering');
    expect(validated.curtainVideoContextEnabled).toBe(true);

    const exported = serializeSettingsExport(validated);
    expect(exported).not.toContain('geminiApiKey');
    expect(exported).not.toContain('openaiApiKey');

    const imported = parseImportedSettings(exported);
    expect(imported.curtainIntermissionMode).toBe('facts');
    expect(imported.curtainPresetTopics).toEqual(['science', 'space']);
    expect(imported.curtainCustomTopics).toEqual(['Quantum Computing', 'Jazz Guitar', 'A', 'B', 'C']);
    expect(imported.curtainTopicPrompt).toBe('Focus on 90s probes keep crisp engineering');
    expect(imported.curtainVideoContextEnabled).toBe(true);

    // Empty optional topic prompt string must import cleanly
    const withEmptyPrompt = parseImportedSettings(serializeSettingsExport({ ...validated, curtainTopicPrompt: '' }));
    expect(withEmptyPrompt.curtainTopicPrompt).toBe('');

    expect(() =>
      parseImportedSettings(JSON.stringify({ curtainIntermissionMode: 'bogus' })),
    ).toThrow(/curtainIntermissionMode/i);
  });
});

