/**
 * Options page script.
 * Handles hotkey recording, settings persistence, stats display,
 * recent activity log, theme management, and touch-device adaptive UI.
 */

import { serializeKeyCombo, keyComboFromEvent } from '../../src/shared/keycombo';
import { createIntermissionController } from './intermissionUi';
import {
  isMobileTouchDevice,
  isSmartTVDevice,
  ensureDeviceAutoSkipDefault,
  markDeviceAutoSkipConfigured,
} from '../../src/shared/device';
import {
  loadSettings,
  saveSettings,
  loadStats,
  clearRecentSkips,
  hasYouTubeConflict,
  formatTimeSaved,
  getSkipsToday,
  getSkipsThisWeek,
  subscribeSettingsChanges,
  isSyncEnabled,
  setSyncEnabled,
  serializeSettingsExport,
  parseImportedSettings,
  normalizeChannelKey,
  sanitizeAllowlistedChannels,
  formatChannelDisplay,
  DEFAULT_SETTINGS,
  type SkiSettings,
  type SkiStats,
  type RecentSkip,
} from '../../src/shared/settings';

// ── DOM references ───────────────────────────────────────────────────

const hotkeyInput = document.getElementById('hotkey-input') as HTMLInputElement;
const recordBtn = document.getElementById('record-btn') as HTMLButtonElement;
const resetBtn = document.getElementById('reset-hotkey') as HTMLButtonElement;
const conflictWarning = document.getElementById('conflict-warning') as HTMLElement;
const extensionEnabledCheckbox = document.getElementById('extension-enabled') as HTMLInputElement;
const showToastCheckbox = document.getElementById('show-toast') as HTMLInputElement;
const autoSkipCheckbox = document.getElementById('auto-skip') as HTMLInputElement;
const muteAdsCheckbox = document.getElementById('mute-ads') as HTMLInputElement;
const dimAdsCheckbox = document.getElementById('dim-ads') as HTMLInputElement;
const dimOpacityRow = document.getElementById('dim-opacity-row') as HTMLElement;
const dimOpacityInput = document.getElementById('dim-opacity') as HTMLInputElement;
const dimOpacityValueEl = document.getElementById('dim-opacity-value') as HTMLElement;
const autoDismissPauseCheckbox = document.getElementById('auto-dismiss-pause-prompt') as HTMLInputElement;
const trackHistoryCheckbox = document.getElementById('track-history') as HTMLInputElement;
const versionEl = document.getElementById('version') as HTMLElement;

// Creator allowlist elements
const allowlistInput = document.getElementById('allowlist-input') as HTMLInputElement;
const allowlistAddBtn = document.getElementById('allowlist-add-btn') as HTMLButtonElement;
const allowlistError = document.getElementById('allowlist-error') as HTMLElement;
const allowlistListEl = document.getElementById('allowlist-list') as HTMLElement;

// Profile sync & JSON backup elements
const syncEnabledCheckbox = document.getElementById('sync-enabled') as HTMLInputElement;
const exportSettingsBtn = document.getElementById('export-settings-btn') as HTMLButtonElement;
const importSettingsBtn = document.getElementById('import-settings-btn') as HTMLButtonElement;
const importSettingsFile = document.getElementById('import-settings-file') as HTMLInputElement;
const backupStatusEl = document.getElementById('backup-status') as HTMLElement;

// Touch/mobile elements
const touchBanner = document.getElementById('touch-banner') as HTMLElement;
const autoSkipRec = document.getElementById('auto-skip-rec') as HTMLElement;
const hotkeyHintMobile = document.getElementById('hotkey-hint-mobile') as HTMLElement;

// Stats elements
const skipCountEl = document.getElementById('skip-count') as HTMLElement;
const timeSavedEl = document.getElementById('time-saved') as HTMLElement;
const skipsTodayEl = document.getElementById('skips-today') as HTMLElement;
const skipsWeekEl = document.getElementById('skips-week') as HTMLElement;
const manualCountEl = document.getElementById('manual-count') as HTMLElement;
const manualCountLegendEl = document.getElementById('manual-count-legend') as HTMLElement;
const autoCountEl = document.getElementById('auto-count') as HTMLElement;
const breakdownManualEl = document.getElementById('breakdown-manual') as HTMLElement;
const breakdownAutoEl = document.getElementById('breakdown-auto') as HTMLElement;

// Recent activity elements
const recentActivitySection = document.getElementById('recent-activity-section') as HTMLElement;
const recentListEl = document.getElementById('recent-list') as HTMLElement;
const recentActionsEl = document.getElementById('recent-actions') as HTMLElement;
const recentCountEl = document.getElementById('recent-count') as HTMLElement;
const clearHistoryBtn = document.getElementById('clear-history') as HTMLButtonElement;

// Welcome card elements
const welcomeCard = document.getElementById('welcome-card') as HTMLElement;
const welcomeDismissBtn = document.getElementById('welcome-dismiss') as HTMLButtonElement;
const welcomeText = document.getElementById('welcome-text') as HTMLElement;

// Donation card elements
const donationCard = document.getElementById('donation-card') as HTMLElement;
const donationSkipCount = document.getElementById('donation-skip-count') as HTMLElement;
const donationSnoozeBtn = document.getElementById('donation-snooze') as HTMLButtonElement;
const donationDismissBtn = document.getElementById('donation-dismiss') as HTMLButtonElement;

const intermissionController = createIntermissionController({
  getSettings: () => currentSettings,
  updateSettings: async (partial) => {
    currentSettings = { ...currentSettings, ...partial };
    await saveSettings(partial);
  },
  showSaveConfirm,
});

// Share elements
const shareBtn = document.getElementById('share-btn') as HTMLButtonElement;
const shareToast = document.getElementById('share-toast') as HTMLElement;

let isRecording = false;
let currentSettings: SkiSettings;
let isFirstLoad = true;

// Detect touch device or Smart TV / Leanback browser
const isTouchDevice = isMobileTouchDevice();
const isTVDevice = isSmartTVDevice();

// ── Theme Management ─────────────────────────────────────────────────

type ThemeMode = 'system' | 'light' | 'dark';
let currentTheme: ThemeMode = 'system';

function loadTheme(): void {
  const saved = localStorage.getItem('ski-theme') as ThemeMode | null;
  currentTheme = saved && ['system', 'light', 'dark'].includes(saved) ? saved : 'system';
  applyTheme();
}

function applyTheme(): void {
  let resolved: 'light' | 'dark';
  if (currentTheme === 'system') {
    resolved = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } else {
    resolved = currentTheme;
  }
  document.documentElement.setAttribute('data-theme', resolved);
  updateThemeIcon();
}

function cycleTheme(): void {
  const modes: ThemeMode[] = ['system', 'light', 'dark'];
  const idx = modes.indexOf(currentTheme);
  currentTheme = modes[(idx + 1) % modes.length] ?? 'system';
  localStorage.setItem('ski-theme', currentTheme);
  applyTheme();
}

function updateThemeIcon(): void {
  const btn = document.getElementById('theme-toggle');
  if (!btn) return;
  const icons: Record<ThemeMode, string> = { system: '💻', light: '☀️', dark: '🌙' };
  btn.textContent = icons[currentTheme];
  btn.title = `Theme: ${currentTheme}`;
}

// Listen for system theme changes
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (currentTheme === 'system') applyTheme();
});

// ── Count-up Animation ───────────────────────────────────────────────

function animateCountUp(el: HTMLElement, target: number, suffix = '', duration = 600): void {
  if (target === 0) {
    el.textContent = '0' + suffix;
    return;
  }
  const start = performance.now();
  const update = (now: number) => {
    const elapsed = now - start;
    const progress = Math.min(elapsed / duration, 1);
    // easeOutCubic
    const eased = 1 - Math.pow(1 - progress, 3);
    const current = Math.floor(eased * target);
    el.textContent = current.toLocaleString() + suffix;
    if (progress < 1) {
      requestAnimationFrame(update);
    } else {
      el.textContent = target.toLocaleString() + suffix;
    }
  };
  requestAnimationFrame(update);
}

// ── Save Confirmation ────────────────────────────────────────────────

function showSaveConfirm(input: HTMLElement): void {
  const row = input.closest('.setting-row');
  if (!row) return;
  const check = row.querySelector('.save-check');
  if (!check) return;
  check.classList.add('show');
  setTimeout(() => check.classList.remove('show'), 1500);
}

// ── Welcome Card ─────────────────────────────────────────────────────

function initWelcomeCard(): void {
  if (localStorage.getItem('ski-welcome-dismissed')) return;
  welcomeCard.hidden = false;

  // Customize message for touch devices (phones/tablets) and Smart TVs
  if (isTouchDevice || isTVDevice) {
    const kbd = document.createElement('kbd');
    kbd.textContent = 'Tab';
    welcomeText.replaceChildren(
      document.createTextNode('Auto-skip is enabled — ads will be skipped automatically. Connect a keyboard to use the '),
      kbd,
      document.createTextNode(' hotkey too.')
    );
  }
}

// ── Initialize ───────────────────────────────────────────────────────

async function init(): Promise<void> {
  // Apply theme immediately
  loadTheme();

  // Set version from manifest
  const manifest = browser.runtime.getManifest();
  versionEl.textContent = manifest.version ?? '1.0.0';

  // Load settings, sync preference, and stats in parallel, and apply phone/tablet/TV Auto-Skip default if first run
  const [loadedSettings, syncOn, stats] = await Promise.all([
    loadSettings(),
    isSyncEnabled(),
    loadStats(),
  ]);
  currentSettings = await ensureDeviceAutoSkipDefault(loadedSettings);
  syncEnabledCheckbox.checked = syncOn;

  // Touch / Smart TV adaptive UI
  if (isTouchDevice || isTVDevice) {
    touchBanner.hidden = false;
    autoSkipRec.hidden = false;
    hotkeyHintMobile.hidden = false;
    if (isTVDevice) {
      touchBanner.textContent =
        '📺 Smart TV / Leanback mode detected — Auto-Skip is recommended so ads skip without needing a keyboard.';
    }
  }

  // Welcome card
  initWelcomeCard();

  await intermissionController.init();
  updateUI();
  updateStats(stats);
}

function renderDimOpacityControl(opacity: number, isDisabled: boolean): void {
  const clamped = Math.min(100, Math.max(10, Math.round(opacity)));
  const progress = ((clamped - 10) / 90) * 100;
  dimOpacityInput.value = String(clamped);
  dimOpacityInput.style.setProperty('--range-progress', `${progress}%`);
  dimOpacityInput.disabled = isDisabled;
  dimOpacityValueEl.textContent = `${clamped}%`;
  dimOpacityRow?.classList.toggle('is-disabled', isDisabled);
}

function updateUI(): void {
  hotkeyInput.value = serializeKeyCombo({
    code: currentSettings.keyCode,
    ctrlKey: currentSettings.ctrlKey,
    altKey: currentSettings.altKey,
    shiftKey: currentSettings.shiftKey,
    metaKey: currentSettings.metaKey,
  });

  extensionEnabledCheckbox.checked = currentSettings.enabled;
  showToastCheckbox.checked = currentSettings.showToast;
  autoSkipCheckbox.checked = currentSettings.autoSkip;
  muteAdsCheckbox.checked = currentSettings.muteAds;
  dimAdsCheckbox.checked = currentSettings.dimAds;
  autoDismissPauseCheckbox.checked = currentSettings.autoDismissPausePrompt;
  trackHistoryCheckbox.checked = currentSettings.trackHistory;

  // Dependent toggles are disabled when Ski itself is paused
  autoSkipCheckbox.disabled = !currentSettings.enabled;
  muteAdsCheckbox.disabled = !currentSettings.enabled;
  dimAdsCheckbox.disabled = !currentSettings.enabled;
  showToastCheckbox.disabled = !currentSettings.enabled;
  autoDismissPauseCheckbox.disabled = !currentSettings.enabled;
  renderDimOpacityControl(
    currentSettings.dimOpacity,
    !currentSettings.enabled || !currentSettings.dimAds
  );

  // Show conflict warning
  conflictWarning.hidden = !hasYouTubeConflict(currentSettings);

  // Render allowlist
  renderAllowlist(currentSettings.allowlistedChannels);

  // Show/hide recent activity section
  recentActivitySection.hidden = !currentSettings.trackHistory;

  intermissionController.render(currentSettings);
}

function renderAllowlist(channels: readonly string[]): void {
  allowlistListEl.replaceChildren();
  if (!channels || channels.length === 0) {
    const p = document.createElement('p');
    p.className = 'hint allowlist-empty';
    p.textContent =
      'No creators allowlisted yet. You can also toggle support directly from the toolbar popup on any video.';
    allowlistListEl.appendChild(p);
    return;
  }

  for (const key of channels) {
    const item = document.createElement('div');
    item.className = 'allowlist-item';

    const label = document.createElement('span');
    label.className = 'allowlist-handle';
    label.textContent = formatChannelDisplay(key);
    label.title = key;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'allowlist-remove-btn';
    removeBtn.textContent = 'Remove';
    removeBtn.setAttribute('aria-label', `Remove ${formatChannelDisplay(key)} from allowlist`);
    removeBtn.addEventListener('click', async () => {
      const next = currentSettings.allowlistedChannels.filter(entry => entry !== key);
      currentSettings.allowlistedChannels = next;
      renderAllowlist(next);
      await saveSettings({ allowlistedChannels: next });
    });

    item.appendChild(label);
    item.appendChild(removeBtn);
    allowlistListEl.appendChild(item);
  }
}

function updateStats(stats: SkiStats): void {
  const { skipCount, autoSkipCount, manualSkipCount } = stats;

  if (isFirstLoad) {
    // Animate counters on first load
    animateCountUp(skipCountEl, skipCount);
    animateCountUp(skipsTodayEl, getSkipsToday(stats));
    animateCountUp(skipsWeekEl, getSkipsThisWeek(stats));
    animateCountUp(manualCountEl, manualSkipCount);
    isFirstLoad = false;
  } else {
    // Instant update with bump animation
    skipCountEl.textContent = skipCount.toLocaleString();
    skipCountEl.classList.add('bump');
    setTimeout(() => skipCountEl.classList.remove('bump'), 200);

    skipsTodayEl.textContent = getSkipsToday(stats).toLocaleString();
    skipsWeekEl.textContent = getSkipsThisWeek(stats).toLocaleString();
    manualCountEl.textContent = manualSkipCount.toLocaleString();
  }

  // These don't animate (formatted strings)
  timeSavedEl.textContent = `~${formatTimeSaved(skipCount)}`;

  // Legend counts
  manualCountLegendEl.textContent = manualSkipCount.toLocaleString();
  autoCountEl.textContent = autoSkipCount.toLocaleString();

  // Breakdown bar
  const total = autoSkipCount + manualSkipCount;
  if (total > 0) {
    const manualPct = Math.round((manualSkipCount / total) * 100);
    breakdownManualEl.style.width = `${manualPct}%`;
    breakdownAutoEl.style.width = `${100 - manualPct}%`;
  } else {
    breakdownManualEl.style.width = '100%';
    breakdownAutoEl.style.width = '0%';
  }

  // Recent activity
  renderRecentSkips(stats.recentSkips);

  // Check donation milestone prompt (25+ skips)
  checkDonationMilestone(stats);
}

function checkDonationMilestone(stats: SkiStats): void {
  if (!donationCard) return;
  const isEligible = stats.skipCount >= 25;
  const isDismissed = currentSettings.donationDismissed;
  const isSnoozed = Date.now() < currentSettings.donationSnoozedUntil;

  if (isEligible && !isDismissed && !isSnoozed) {
    if (donationSkipCount) {
      donationSkipCount.textContent = stats.skipCount.toLocaleString();
    }
    donationCard.hidden = false;
  } else {
    donationCard.hidden = true;
  }
}

function renderRecentSkips(skips: RecentSkip[]): void {
  recentListEl.replaceChildren();

  if (!skips || skips.length === 0) {
    recentActionsEl.hidden = true;
    recentCountEl.textContent = '';
    const p = document.createElement('p');
    p.className = 'hint recent-empty';
    p.textContent = 'No activity yet. Skip some ads!';
    recentListEl.appendChild(p);
    return;
  }

  recentActionsEl.hidden = false;
  recentCountEl.textContent = `${skips.length} ${skips.length === 1 ? 'entry' : 'entries'}`;

  for (const skip of skips) {
    const time = formatTimeAgo(skip.timestamp);
    const icon = skip.method === 'auto' ? '⚡' : '⌨';
    const methodLabel = skip.method === 'auto' ? 'Auto' : 'Manual';
    const title = skip.title || 'Unknown video';

    const item = document.createElement('div');
    item.className = 'recent-item';

    const iconSpan = document.createElement('span');
    iconSpan.className = 'recent-icon';
    iconSpan.textContent = icon;
    iconSpan.setAttribute('aria-hidden', 'true');

    const infoDiv = document.createElement('div');
    infoDiv.className = 'recent-info';

    const titleSpan = document.createElement('span');
    titleSpan.className = 'recent-title';
    titleSpan.textContent = title;
    titleSpan.title = title;

    const metaSpan = document.createElement('span');
    metaSpan.className = 'recent-meta';
    metaSpan.textContent = `${methodLabel} · ${time}`;
    metaSpan.title = new Date(skip.timestamp).toLocaleString();

    infoDiv.appendChild(titleSpan);
    infoDiv.appendChild(metaSpan);
    item.appendChild(iconSpan);
    item.appendChild(infoDiv);

    recentListEl.appendChild(item);
  }
}

function formatTimeAgo(timestamp: number): string {
  const diff = Date.now() - timestamp;
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

// ── Hotkey Recording ─────────────────────────────────────────────────

function startRecording(): void {
  isRecording = true;
  hotkeyInput.value = 'Press a key...';
  hotkeyInput.classList.add('recording');
  recordBtn.textContent = 'Cancel';
  hotkeyInput.focus();
}

function stopRecording(): void {
  isRecording = false;
  hotkeyInput.classList.remove('recording');
  recordBtn.textContent = 'Change';
  updateUI();
}

recordBtn.addEventListener('click', () => {
  if (isRecording) {
    stopRecording();
  } else {
    startRecording();
  }
});

hotkeyInput.addEventListener('click', () => {
  if (!isRecording) startRecording();
});

document.addEventListener('keydown', async (event: KeyboardEvent) => {
  if (!isRecording) return;

  // Ignore modifier-only presses
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;

  event.preventDefault();
  event.stopPropagation();

  const combo = keyComboFromEvent(event);
  if (!combo.code || combo.code === 'Unidentified') return;

  currentSettings = {
    ...currentSettings,
    keyCode: combo.code,
    ctrlKey: combo.ctrlKey,
    altKey: combo.altKey,
    shiftKey: combo.shiftKey,
    metaKey: combo.metaKey,
  };

  await saveSettings({
    keyCode: combo.code,
    ctrlKey: combo.ctrlKey,
    altKey: combo.altKey,
    shiftKey: combo.shiftKey,
    metaKey: combo.metaKey,
  });

  stopRecording();
});

// ── Reset to Default ─────────────────────────────────────────────────

resetBtn.addEventListener('click', async () => {
  currentSettings = {
    ...currentSettings,
    keyCode: DEFAULT_SETTINGS.keyCode,
    ctrlKey: DEFAULT_SETTINGS.ctrlKey,
    altKey: DEFAULT_SETTINGS.altKey,
    shiftKey: DEFAULT_SETTINGS.shiftKey,
    metaKey: DEFAULT_SETTINGS.metaKey,
  };

  await saveSettings({
    keyCode: DEFAULT_SETTINGS.keyCode,
    ctrlKey: DEFAULT_SETTINGS.ctrlKey,
    altKey: DEFAULT_SETTINGS.altKey,
    shiftKey: DEFAULT_SETTINGS.shiftKey,
    metaKey: DEFAULT_SETTINGS.metaKey,
  });

  updateUI();
});

// ── Toggle Listeners ─────────────────────────────────────────────────

extensionEnabledCheckbox.addEventListener('change', async () => {
  currentSettings.enabled = extensionEnabledCheckbox.checked;
  updateUI();
  await saveSettings({ enabled: currentSettings.enabled });
  showSaveConfirm(extensionEnabledCheckbox);
});

showToastCheckbox.addEventListener('change', async () => {
  currentSettings.showToast = showToastCheckbox.checked;
  await saveSettings({ showToast: currentSettings.showToast });
  showSaveConfirm(showToastCheckbox);
});

autoSkipCheckbox.addEventListener('change', async () => {
  currentSettings.autoSkip = autoSkipCheckbox.checked;
  await markDeviceAutoSkipConfigured();
  await saveSettings({ autoSkip: currentSettings.autoSkip, autoSkipConfigured: true });
  showSaveConfirm(autoSkipCheckbox);
});

muteAdsCheckbox.addEventListener('change', async () => {
  currentSettings.muteAds = muteAdsCheckbox.checked;
  await saveSettings({ muteAds: currentSettings.muteAds });
  showSaveConfirm(muteAdsCheckbox);
});

dimAdsCheckbox.addEventListener('change', async () => {
  currentSettings.dimAds = dimAdsCheckbox.checked;
  renderDimOpacityControl(
    currentSettings.dimOpacity,
    !currentSettings.enabled || !currentSettings.dimAds
  );
  intermissionController.render(currentSettings);
  await saveSettings({ dimAds: currentSettings.dimAds });
  showSaveConfirm(dimAdsCheckbox);
});

dimOpacityInput.addEventListener('input', () => {
  const nextOpacity = Number(dimOpacityInput.value);
  currentSettings.dimOpacity = nextOpacity;
  renderDimOpacityControl(nextOpacity, !currentSettings.enabled || !currentSettings.dimAds);
});

dimOpacityInput.addEventListener('change', async () => {
  const nextOpacity = Math.min(100, Math.max(10, Math.round(Number(dimOpacityInput.value))));
  currentSettings.dimOpacity = nextOpacity;
  renderDimOpacityControl(nextOpacity, !currentSettings.enabled || !currentSettings.dimAds);
  await saveSettings({ dimOpacity: nextOpacity });
  showSaveConfirm(dimOpacityInput);
});

trackHistoryCheckbox.addEventListener('change', async () => {
  currentSettings.trackHistory = trackHistoryCheckbox.checked;
  await saveSettings({ trackHistory: currentSettings.trackHistory });
  recentActivitySection.hidden = !currentSettings.trackHistory;
  showSaveConfirm(trackHistoryCheckbox);
});

autoDismissPauseCheckbox.addEventListener('change', async () => {
  currentSettings.autoDismissPausePrompt = autoDismissPauseCheckbox.checked;
  await saveSettings({ autoDismissPausePrompt: currentSettings.autoDismissPausePrompt });
  showSaveConfirm(autoDismissPauseCheckbox);
});

// ── Creator Allowlist Management ─────────────────────────────────────

async function addAllowlistFromInput(): Promise<void> {
  const key = normalizeChannelKey(allowlistInput.value);
  if (!key) {
    allowlistError.textContent = 'Enter a YouTube @handle, channel URL, or channel name.';
    allowlistError.hidden = false;
    return;
  }
  allowlistError.hidden = true;
  const next = sanitizeAllowlistedChannels([key, ...currentSettings.allowlistedChannels]);
  currentSettings.allowlistedChannels = next;
  allowlistInput.value = '';
  renderAllowlist(next);
  await saveSettings({ allowlistedChannels: next });
}

allowlistAddBtn.addEventListener('click', () => {
  void addAllowlistFromInput();
});

allowlistInput.addEventListener('input', () => {
  allowlistError.hidden = true;
});

allowlistInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    void addAllowlistFromInput();
  }
});

// ── Profile Sync & JSON Backup ───────────────────────────────────────

function showBackupStatus(message: string, isError = false): void {
  backupStatusEl.textContent = message;
  backupStatusEl.classList.toggle('is-error', isError);
  backupStatusEl.hidden = false;
}

syncEnabledCheckbox.addEventListener('change', async () => {
  const enabled = syncEnabledCheckbox.checked;
  currentSettings = await setSyncEnabled(enabled);
  updateUI();
  showSaveConfirm(syncEnabledCheckbox);
  showBackupStatus(
    enabled
      ? 'Cross-device sync enabled — using synced profile settings.'
      : 'Device-local profile enabled — settings on this device stay independent.',
  );
});

exportSettingsBtn.addEventListener('click', () => {
  const json = serializeSettingsExport(currentSettings);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const dateStamp = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `ski-settings-${dateStamp}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  showBackupStatus(`Exported settings to ski-settings-${dateStamp}.json.`);
});

importSettingsBtn.addEventListener('click', () => {
  importSettingsFile.value = '';
  importSettingsFile.click();
});

importSettingsFile.addEventListener('change', async () => {
  const file = importSettingsFile.files?.[0];
  if (!file) return;

  if (file.size > 1024 * 1024) {
    showBackupStatus('Backup file is too large (max 1 MB).', true);
    return;
  }

  try {
    const rawText = await file.text();
    const imported = parseImportedSettings(rawText);
    currentSettings = imported;
    await markDeviceAutoSkipConfigured();
    await saveSettings(imported);
    updateUI();
    showBackupStatus(`Imported settings from ${file.name}.`);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to import settings.';
    showBackupStatus(message, true);
  }
});

// ── Clear History ────────────────────────────────────────────────────

clearHistoryBtn.addEventListener('click', async () => {
  await clearRecentSkips();
  renderRecentSkips([]);
});

// ── Welcome Card Dismiss ─────────────────────────────────────────────

welcomeDismissBtn.addEventListener('click', () => {
  welcomeCard.hidden = true;
  localStorage.setItem('ski-welcome-dismissed', '1');
});

// ── Donation Card Handlers ───────────────────────────────────────────

donationSnoozeBtn?.addEventListener('click', async () => {
  const snoozeUntil = Date.now() + 7 * 24 * 60 * 60 * 1000; // 7 days
  currentSettings.donationSnoozedUntil = snoozeUntil;
  donationCard.hidden = true;
  await saveSettings({ donationSnoozedUntil: snoozeUntil });
});

donationDismissBtn?.addEventListener('click', async () => {
  currentSettings.donationDismissed = true;
  donationCard.hidden = true;
  await saveSettings({ donationDismissed: true });
});

// ── Share Button Handler ─────────────────────────────────────────────

shareBtn?.addEventListener('click', async () => {
  const shareUrl = 'https://github.com/WinterJackson/ski';
  const shareData = {
    title: 'Ski Extension — Skip YouTube Ads with a Key',
    text: 'Check out Ski Extension: a fast, private browser extension to skip YouTube ads instantly with one key or auto-skip.',
    url: shareUrl,
  };

  try {
    if (navigator.share && navigator.canShare && navigator.canShare(shareData)) {
      await navigator.share(shareData);
      return;
    }
  } catch {
    // Fall back to clipboard below
  }

  try {
    await navigator.clipboard.writeText(shareUrl);
    if (shareToast) {
      shareToast.classList.add('show');
      setTimeout(() => shareToast.classList.remove('show'), 2000);
    }
  } catch {
    // Non-critical
  }
});

// ── Theme Toggle ─────────────────────────────────────────────────────

document.getElementById('theme-toggle')?.addEventListener('click', cycleTheme);

// ── Live Stats Updates ───────────────────────────────────────────────

subscribeSettingsChanges(async (nextSettings) => {
  currentSettings = nextSettings;
  syncEnabledCheckbox.checked = await isSyncEnabled();
  updateUI();
});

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
    updateStats(stats);
  }
});

// ── Start ────────────────────────────────────────────────────────────

init();
