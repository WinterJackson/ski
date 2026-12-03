/**
 * Popup script — quick-access toolbar popup.
 * Controls Master On/Off switch, auto-skip toggle, and glanceable stats.
 */

import {
  loadSettings,
  saveSettings,
  loadStats,
  formatTimeSaved,
  getSkipsToday,
  subscribeSettingsChanges,
  isChannelAllowlisted,
  sanitizeAllowlistedChannels,
  normalizeChannelKey,
  DEFAULT_SETTINGS,
  type SkiSettings,
} from '../../src/shared/settings';
import { serializeKeyCombo } from '../../src/shared/keycombo';
import {
  ensureDeviceAutoSkipDefault,
  markDeviceAutoSkipConfigured,
} from '../../src/shared/device';

interface ActiveTabChannel {
  key: string;
  name: string;
}

// ── DOM references ───────────────────────────────────────────────────

const powerCard = document.getElementById('power-card') as HTMLElement;
const masterToggle = document.getElementById('master-toggle') as HTMLInputElement;
const powerTitle = document.getElementById('power-title') as HTMLElement;
const powerSubtitle = document.getElementById('power-subtitle') as HTMLElement;
const powerHint = document.getElementById('power-hint') as HTMLElement;

const subSection = document.getElementById('sub-section') as HTMLElement;
const autoSkipToggle = document.getElementById('auto-skip-toggle') as HTMLInputElement;
const muteAdsToggle = document.getElementById('mute-ads-toggle') as HTMLInputElement;
const dimAdsToggle = document.getElementById('dim-ads-toggle') as HTMLInputElement;

const channelCard = document.getElementById('channel-card') as HTMLElement;
const channelNameLabel = document.getElementById('channel-name-label') as HTMLElement;
const channelAllowlistToggle = document.getElementById('channel-allowlist-toggle') as HTMLInputElement;

const statsRow = document.getElementById('stats-row') as HTMLElement;
const skipCountEl = document.getElementById('skip-count') as HTMLElement;
const timeSavedEl = document.getElementById('time-saved') as HTMLElement;
const todayCountEl = document.getElementById('today-count') as HTMLElement;

const versionEl = document.getElementById('version') as HTMLElement;
const openOptionsBtn = document.getElementById('open-options') as HTMLElement;
const fullSettingsLink = document.getElementById('full-settings') as HTMLElement;

let cachedSettings: SkiSettings = { ...DEFAULT_SETTINGS };
let activeTabChannel: ActiveTabChannel | null = null;

// ── Immediate Theme Initialization ────────────────────────────────────
(function initTheme(): void {
  const t = localStorage.getItem('ski-theme') || 'system';
  const resolved = t === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : t;
  document.documentElement.setAttribute('data-theme', resolved);
})();

// ── Initialize ───────────────────────────────────────────────────────

async function detectActiveTabChannel(): Promise<ActiveTabChannel | null> {
  try {
    const tabs = await browser.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (!tab?.id || !tab.url || !/youtube(?:-nocookie)?\.com/i.test(tab.url)) {
      return null;
    }
    const response = (await browser.tabs.sendMessage(tab.id, { type: 'SKI_GET_CHANNEL' })) as
      | { channel?: ActiveTabChannel | null }
      | undefined;
    if (response?.channel?.key) {
      return response.channel;
    }
  } catch {
    // Non-YouTube tab, pre-hydration, or iframe/restricted URL
  }
  return null;
}

function renderChannelCard(settings: SkiSettings): void {
  if (!activeTabChannel) {
    channelCard.hidden = true;
    return;
  }
  channelCard.hidden = false;
  channelNameLabel.textContent = activeTabChannel.name;
  channelNameLabel.title = activeTabChannel.key;
  channelAllowlistToggle.checked = isChannelAllowlisted(
    activeTabChannel.key,
    settings.allowlistedChannels,
  );
  channelAllowlistToggle.disabled = !settings.enabled;
  channelCard.classList.toggle('is-supported', channelAllowlistToggle.checked);
}

async function init(): Promise<void> {
  // Version
  const manifest = browser.runtime.getManifest();
  versionEl.textContent = manifest.version ?? '1.0.0';

  // Load settings, stats, and active tab creator in parallel
  const [loadedSettings, stats, detectedChannel] = await Promise.all([
    loadSettings(),
    loadStats(),
    detectActiveTabChannel(),
  ]);
  const settings = await ensureDeviceAutoSkipDefault(loadedSettings);
  cachedSettings = settings;
  activeTabChannel = detectedChannel;

  // Render initial UI state
  masterToggle.checked = settings.enabled;
  autoSkipToggle.checked = settings.autoSkip;
  muteAdsToggle.checked = settings.muteAds;
  dimAdsToggle.checked = settings.dimAds;
  renderChannelCard(settings);
  renderPowerState(settings);

  // Stats
  skipCountEl.textContent = stats.skipCount.toLocaleString();
  timeSavedEl.textContent = `~${formatTimeSaved(stats.skipCount)}`;
  todayCountEl.textContent = getSkipsToday(stats).toLocaleString();
}

function createKbd(text: string): HTMLElement {
  const kbd = document.createElement('kbd');
  kbd.textContent = text;
  return kbd;
}

function renderPowerState(settings: SkiSettings): void {
  const isEnabled = settings.enabled;
  const isAutoSkip = settings.autoSkip;

  const keyLabel = serializeKeyCombo({
    code: settings.keyCode,
    ctrlKey: settings.ctrlKey,
    altKey: settings.altKey,
    shiftKey: settings.shiftKey,
    metaKey: settings.metaKey,
  });

  if (isEnabled) {
    const channelAllowed = Boolean(
      activeTabChannel && isChannelAllowlisted(activeTabChannel.key, settings.allowlistedChannels),
    );
    powerCard.classList.toggle('is-active', !channelAllowed);
    powerCard.classList.toggle('is-supported', channelAllowed);
    powerCard.classList.remove('is-paused');
    subSection.classList.toggle('disabled', channelAllowed);
    statsRow.classList.remove('disabled');
    autoSkipToggle.disabled = channelAllowed;
    muteAdsToggle.disabled = channelAllowed;
    dimAdsToggle.disabled = channelAllowed;

    if (channelAllowed && activeTabChannel) {
      powerTitle.textContent = 'Supporting Creator';
      powerSubtitle.textContent = `Paused on ${activeTabChannel.name}`;
      powerHint.textContent = 'Ads play normally on this creator channel.';
    } else {
      powerTitle.textContent = 'Ski is Active';
      if (isAutoSkip) {
        powerSubtitle.textContent = 'Auto-skipping ads';
        powerHint.replaceChildren(
          document.createTextNode('Auto-skip active ⚡ (or press '),
          createKbd(keyLabel),
          document.createTextNode(')')
        );
      } else {
        powerSubtitle.textContent = 'Hotkey mode active';
        powerHint.replaceChildren(
          document.createTextNode('Press '),
          createKbd(keyLabel),
          document.createTextNode(' during an ad to skip')
        );
      }
    }
  } else {
    powerCard.classList.remove('is-active', 'is-supported');
    powerCard.classList.add('is-paused');
    powerTitle.textContent = 'Ski is Paused';
    powerSubtitle.textContent = 'Extension is turned off';
    powerHint.textContent = 'Ski is off. YouTube ads will play normally.';
    subSection.classList.add('disabled');
    statsRow.classList.add('disabled');
    autoSkipToggle.disabled = true;
    muteAdsToggle.disabled = true;
    dimAdsToggle.disabled = true;
  }
}

// ── Toggle Master On / Off ───────────────────────────────────────────

masterToggle.addEventListener('change', async () => {
  const enabled = masterToggle.checked;
  cachedSettings.enabled = enabled;
  renderChannelCard(cachedSettings);
  renderPowerState(cachedSettings);
  await saveSettings({ enabled });
});

// ── Toggle Channel Allowlist ─────────────────────────────────────────

channelAllowlistToggle.addEventListener('change', async () => {
  if (!activeTabChannel) return;
  const key = normalizeChannelKey(activeTabChannel.key);
  if (!key) return;

  const current = sanitizeAllowlistedChannels(cachedSettings.allowlistedChannels);
  const nextList = channelAllowlistToggle.checked
    ? sanitizeAllowlistedChannels([key, ...current])
    : current.filter(entry => entry !== key);

  cachedSettings.allowlistedChannels = nextList;
  renderChannelCard(cachedSettings);
  renderPowerState(cachedSettings);
  await saveSettings({ allowlistedChannels: nextList });
});

// ── Toggle Auto-Skip ─────────────────────────────────────────────────

autoSkipToggle.addEventListener('change', async () => {
  const autoSkip = autoSkipToggle.checked;
  cachedSettings.autoSkip = autoSkip;
  renderPowerState(cachedSettings);
  await markDeviceAutoSkipConfigured();
  await saveSettings({ autoSkip, autoSkipConfigured: true });
});

// ── Toggle Mute Ads ──────────────────────────────────────────────────

muteAdsToggle.addEventListener('change', async () => {
  const muteAds = muteAdsToggle.checked;
  cachedSettings.muteAds = muteAds;
  await saveSettings({ muteAds });
});

// ── Toggle Dim Ads ───────────────────────────────────────────────────

dimAdsToggle.addEventListener('change', async () => {
  const dimAds = dimAdsToggle.checked;
  cachedSettings.dimAds = dimAds;
  await saveSettings({ dimAds });
});

// ── Open Full Settings ───────────────────────────────────────────────

function openOptions(): void {
  browser.runtime.openOptionsPage();
  window.close();
}

openOptionsBtn.addEventListener('click', openOptions);
fullSettingsLink.addEventListener('click', (e) => {
  e.preventDefault();
  openOptions();
});

// ── Live Storage Updates ─────────────────────────────────────────────

browser.storage.onChanged.addListener(async (changes, areaName) => {
  if (
    areaName === 'local' &&
    ('skipCount' in changes ||
      'autoSkipCount' in changes ||
      'manualSkipCount' in changes ||
      'dailySkips' in changes ||
      'recentSkips' in changes)
  ) {
    const stats = await loadStats();
    skipCountEl.textContent = stats.skipCount.toLocaleString();
    timeSavedEl.textContent = `~${formatTimeSaved(stats.skipCount)}`;
    todayCountEl.textContent = getSkipsToday(stats).toLocaleString();
  }
});

subscribeSettingsChanges((nextSettings) => {
  cachedSettings = nextSettings;
  masterToggle.checked = nextSettings.enabled;
  autoSkipToggle.checked = nextSettings.autoSkip;
  muteAdsToggle.checked = nextSettings.muteAds;
  dimAdsToggle.checked = nextSettings.dimAds;
  renderChannelCard(nextSettings);
  renderPowerState(nextSettings);
});

// ── Start ────────────────────────────────────────────────────────────

init();
