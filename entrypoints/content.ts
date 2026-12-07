/**
 * Content script entry point.
 * Wires together the detector, hotkey, observer, and toast modules.
 *
 * Runs on YouTube pages (desktop and mobile web).
 * Attaches one capture-phase keydown listener.
 * Reads settings from storage and updates them live when they change.
 *
 * MOBILE SUPPORT:
 * On touch devices (tablets, phones), auto-skip defaults to ON on first run.
 * The hotkey listener is always active — if a keyboard is attached, it works
 * alongside auto-skip. No explicit mode switching needed.
 */

import {
  findSkipButton,
  clickSkipButton,
  triggerMainWorldSkipFallback,
  getPlayerElement,
  isAdShowing,
  loadLearnedSelectors,
  seekAdVideoIfStillShowing,
} from '../src/content/detector';
import { getBridgeEvents } from '../src/content/bridge';
import { shouldTriggerSkip } from '../src/content/hotkey';
import {
  onYouTubeNavigate,
  startPlayerObserver,
  updatePlayerObserverConfig,
  stopAutoSkip,
} from '../src/content/observer';
import {
  clearSkipButtonElevation,
  DIM_CLASS,
  resetAdEffectsState,
  syncSkipButtonVisibility,
} from '../src/content/adEffects';
import {
  extractActiveChannel,
  extractActiveVideoTitle,
  extractNextPlaylistTitle,
  type ActiveChannelInfo,
} from '../src/content/channel';
import {
  CurtainIntermissionPool,
  extractActiveVideoId,
  type ActiveVideoContext,
} from '../src/content/curtainPool';
import {
  startIdlePromptWatcher,
  updateIdlePromptWatcher,
  stopIdlePromptWatcher,
} from '../src/content/idlePrompt';
import { showToast, hideToast } from '../src/content/toast';
import {
  loadSettings,
  recordSkip,
  subscribeSettingsChanges,
  isChannelAllowlisted,
  type SkiSettings,
} from '../src/shared/settings';
import {
  ensureDeviceAutoSkipDefault,
  isSmartTVDevice,
} from '../src/shared/device';

export default defineContentScript({
  matches: [
    '*://www.youtube.com/*',
    '*://m.youtube.com/*',
    '*://www.youtube-nocookie.com/*',
  ],
  allFrames: true,
  runAt: 'document_idle',

  async main() {
    // Skip non-player iframes (comments, tracking, cards) while allowing embeds
    const isTopFrame = window === window.top;
    const isEmbedFrame = location.pathname.startsWith('/embed/');
    const hasPlayer =
      isTopFrame ||
      isEmbedFrame ||
      Boolean(
        document.querySelector(
          'video, #movie_player, #shorts-player, .html5-video-player, ytm-player, ytlr-player'
        )
      );
    if (!hasPlayer) return;

    console.debug('[Ski] Content script loaded on:', location.href);

    // ── Inject main-world helper script ──
    // Runs in YouTube's JavaScript context as a fallback when DOM clicks need player API support.
    // Randomized session event names avoid static window/document fingerprints.
    try {
      const bridgeEvents = getBridgeEvents();
      const script = document.createElement('script');
      script.src = (browser.runtime.getURL as (path: string) => string)('/ski-main.js');
      script.dataset.s = bridgeEvents.skipEvent;
      script.dataset.m = bridgeEvents.muteEvent;
      script.dataset.d = DIM_CLASS;
      (document.head ?? document.documentElement).appendChild(script);
      script.remove();
    } catch {
      // Non-critical — other skip strategies still work
    }

    // Load initial settings and learned selectors in parallel
    const [settings_loaded] = await Promise.all([
      loadSettings(),
      loadLearnedSelectors(),
    ]);
    let settings: SkiSettings = settings_loaded;

    // ── Touch (Phone/Tablet) & Smart TV auto-detection (first run per device) ──
    // Phones, tablets, and Smart TV / Leanback browsers do not necessarily
    // have physical keyboards, so auto-skip defaults to ON on first run.
    settings = await ensureDeviceAutoSkipDefault(settings);
    const isTVMode = isSmartTVDevice();
    const curtainPool = new CurtainIntermissionPool();
    try {
      await curtainPool.warm(settings);
    } catch {
      // Non-critical — curtain still operates cleanly
    }

    // ── Active creator channel, video title, & next playlist tracking ──
    let activeChannel: ActiveChannelInfo | null = null;
    let activeVideoTitle: string | null = null;
    let activeNextPlaylistTitle: string | null = null;
    let activeVideoId: string | null = extractActiveVideoId();
    let channelRetryTimer: ReturnType<typeof setTimeout> | null = null;

    function getCurrentVideoContext(): ActiveVideoContext {
      return {
        videoId: activeVideoId,
        channelKey: activeChannel?.key ?? null,
        channelTitle: activeChannel?.name ?? null,
        videoTitle: activeVideoTitle,
      };
    }

    function isChannelAllowedNow(): boolean {
      return Boolean(
        activeChannel && isChannelAllowlisted(activeChannel.key, settings.allowlistedChannels),
      );
    }

    function isEffectiveEnabled(): boolean {
      return settings.enabled && !isChannelAllowedNow();
    }

    function notifyBackgroundChannelState(): void {
      try {
        void browser.runtime
          .sendMessage({
            type: 'SKI_CHANNEL_STATE',
            allowlisted: isChannelAllowedNow(),
            channel: activeChannel,
          })
          .catch(() => { /* background may be asleep or unavailable in tests */ });
      } catch {
        // Non-critical
      }
    }

    function clearChannelRetry(): void {
      if (channelRetryTimer) {
        clearTimeout(channelRetryTimer);
        channelRetryTimer = null;
      }
    }

    function refreshActiveChannel(options: {
      withRetry?: boolean;
      previousKey?: string | null;
      suppressRuntimeSync?: boolean;
    } = {}): void {
      clearChannelRetry();
      const { withRetry = false, previousKey = null, suppressRuntimeSync = false } = options;
      let retries = 0;

      const check = () => {
        channelRetryTimer = null;
        const isFirstCheck = retries === 0;
        const next = extractActiveChannel();
        const nextTitle = extractActiveVideoTitle();
        const nextPlaylist = extractNextPlaylistTitle();
        const prevKey = activeChannel?.key ?? null;
        const nextKey = next?.key ?? null;
        const prevAvatar = activeChannel?.avatarUrl ?? null;
        const nextAvatar = next?.avatarUrl ?? null;
        const channelChanged =
          nextKey !== prevKey ||
          (next !== null && (next.name !== activeChannel?.name || nextAvatar !== prevAvatar));
        const titleChanged = nextTitle !== activeVideoTitle;
        const playlistChanged = nextPlaylist !== activeNextPlaylistTitle;

        if (channelChanged) {
          activeChannel = next;
          notifyBackgroundChannelState();
        }
        if (titleChanged) {
          activeVideoTitle = nextTitle;
        }
        if (playlistChanged) {
          activeNextPlaylistTitle = nextPlaylist;
        }
        if ((channelChanged || titleChanged || playlistChanged) && (!isFirstCheck || !suppressRuntimeSync)) {
          applyEffectiveRuntimeState();
        }

        const inPlaylistUrl = new URLSearchParams(location.search).has('list');
        // Wait briefly when DOM/avatar/title/playlist hasn't hydrated yet OR still holds the pre-navigation channel
        const needsSettle =
          !next ||
          (previousKey !== null && next.key === previousKey) ||
          nextAvatar === null ||
          nextTitle === null ||
          (inPlaylistUrl && nextPlaylist === null);
        const maxRetries = !next ? 8 : 5;
        if (withRetry && needsSettle && retries < maxRetries) {
          retries++;
          channelRetryTimer = setTimeout(check, 350);
          return;
        }

        if (activeVideoTitle && (activeChannel || retries >= maxRetries)) {
          curtainPool.scheduleVideoPrefetch(settings, getCurrentVideoContext());
        }
      };

      check();
    }

    try {
      browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (msg && typeof msg === 'object' && (msg as { type?: string }).type === 'SKI_GET_CHANNEL') {
          const latest = extractActiveChannel();
          // Avoid letting background/embed subframes race ahead of top-frame channel info with null
          if (!isTopFrame && !latest) {
            return undefined;
          }
          const prevKey = activeChannel?.key ?? null;
          const prevAvatar = activeChannel?.avatarUrl ?? null;
          if (latest) {
            activeChannel = latest;
          } else if (isTopFrame) {
            activeChannel = null;
          }
          if ((activeChannel?.key ?? null) !== prevKey || (activeChannel?.avatarUrl ?? null) !== prevAvatar) {
            notifyBackgroundChannelState();
            applyEffectiveRuntimeState();
          }
          sendResponse({
            channel: activeChannel,
            allowlisted: isChannelAllowedNow(),
          });
          return true;
        }
        return undefined;
      });
    } catch {
      // Non-critical if runtime messaging is unavailable
    }

    // ── Video title capture (for opt-in history tracking) ──
    function getVideoTitle(): string | undefined {
      if (!settings.trackHistory) return undefined;
      return activeVideoTitle ?? extractActiveVideoTitle() ?? 'Unknown video';
    }

    // ── Single Toast Lifecycle Controller ──
    // Ensures toast appears ONCE as "Skipping", stays steady without blinking
    // through consecutive ads, and only disappears after ALL ads are skipped.
    let toastActive = false;
    let toastWatchTimer: ReturnType<typeof setInterval> | null = null;

    function handleToast(method: 'manual' | 'auto'): void {
      if (!settings.showToast) return;

      // 1. Immediately show "Skipping" once without blinking or restarting
      if (!toastActive) {
        toastActive = true;
        const skippingMsg = method === 'auto' ? 'Skipping ⚡' : 'Skipping ⏭';
        try {
          showToast(skippingMsg, false); // autoDismiss: false, stays solid without blinking
        } catch { /* non-critical */ }
      }

      // 2. If a watch loop is already running, keep it running
      if (toastWatchTimer) return;

      let consecutiveCleanChecks = 0;
      let totalChecks = 0;
      const MAX_CHECKS = 60; // 60 * 250ms = 15 seconds max safety timeout

      toastWatchTimer = setInterval(() => {
        totalChecks++;

        if (isAdShowing()) {
          // Ad is still showing (or Ad 2 of 2 has appeared) — reset clean count
          consecutiveCleanChecks = 0;
        } else {
          // Ad is not currently showing
          consecutiveCleanChecks++;
          // Wait for 3 consecutive clean checks (750ms) to ensure double ads didn't just have a brief transition gap
          if (consecutiveCleanChecks >= 3) {
            clearInterval(toastWatchTimer!);
            toastWatchTimer = null;
            toastActive = false;

            // All ads are completely gone! Show the completion toast once.
            const doneMsg = method === 'auto' ? 'Ad auto-skipped ⚡' : 'Ad skipped ⏭';
            try {
              showToast(doneMsg, true); // autoDismiss: true (auto-hides after 2000ms)
            } catch { /* non-critical */ }
            return;
          }
        }

        // Safety timeout: dismiss smoothly if ad is stubborn/unskippable
        if (totalChecks >= MAX_CHECKS) {
          clearInterval(toastWatchTimer!);
          toastWatchTimer = null;
          toastActive = false;
          try {
            hideToast();
          } catch { /* non-critical */ }
        }
      }, 250);
    }

    // ── Shared skip feedback handler ──
    let lastRecordedSkipAt = 0;
    const MIN_SKIP_DEDUP_MS = 150;
    let manualEscalationTimer: ReturnType<typeof setTimeout> | null = null;
    let manualSeekTimer: ReturnType<typeof setTimeout> | null = null;

    function clearManualEscalationTimers(): void {
      if (manualEscalationTimer) {
        clearTimeout(manualEscalationTimer);
        manualEscalationTimer = null;
      }
      if (manualSeekTimer) {
        clearTimeout(manualSeekTimer);
        manualSeekTimer = null;
      }
    }

    function onSkipSuccess(method: 'manual' | 'auto'): void {
      if (!isEffectiveEnabled()) return;
      const now = Date.now();
      if (now - lastRecordedSkipAt < MIN_SKIP_DEDUP_MS) {
        return;
      }
      lastRecordedSkipAt = now;

      handleToast(method);
      recordSkip(method, getVideoTitle());
      console.debug(`[Ski] Ad skipped (${method})`);
    }

    // --- Keydown handler (capture phase on window so YouTube cannot intercept first) ---
    // Strict human mouse parity: 1 keypress = 1 skip of the currently visible Skip button.
    function onKeyDown(event: KeyboardEvent): void {
      if (!isEffectiveEnabled()) return;
      if (!shouldTriggerSkip(event, settings, isTVMode)) return;

      const button = findSkipButton();
      if (!button) return;

      // Consume the hotkey immediately before YouTube or browser focus handles it
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      clickSkipButton(button);
      onSkipSuccess('manual');

      // Drop Ad 1's elevated branch right away so consecutive-ad transitions stay solid black
      const currentPlayer = getPlayerElement();
      if (currentPlayer) {
        clearSkipButtonElevation(currentPlayer);
      }

      clearManualEscalationTimers();
      manualEscalationTimer = setTimeout(() => {
        manualEscalationTimer = null;
        if (!isEffectiveEnabled()) return;
        const player = getPlayerElement();
        if (player && isAdShowing(player) && findSkipButton() === button) {
          triggerMainWorldSkipFallback();
          manualSeekTimer = setTimeout(() => {
            manualSeekTimer = null;
            if (!isEffectiveEnabled()) return;
            const currentP = getPlayerElement();
            if (currentP && isAdShowing(currentP) && findSkipButton() === button) {
              seekAdVideoIfStillShowing();
            }
          }, 180);
        }
        if (settings.dimAds && player && !settings.autoSkip && isAdShowing(player)) {
          syncSkipButtonVisibility(player);
        }
      }, 120);
    }

    window.addEventListener('keydown', onKeyDown, { capture: true });

    // --- Player observer (handles auto-skip, auto-mute, dimming, and idle prompt watcher) ---
    function getObserverConfig() {
      return {
        autoSkip: settings.autoSkip,
        effects: {
          enabled: isEffectiveEnabled(),
          muteAds: settings.muteAds,
          dimAds: settings.dimAds,
          dimOpacity: settings.dimOpacity,
          revealSkipButton: !settings.autoSkip,
          channelAvatarUrl: activeChannel?.avatarUrl ?? null,
          channelName: activeChannel?.name ?? null,
          videoTitle: activeVideoTitle,
          nextPlaylistTitle: activeNextPlaylistTitle,
          curtainIntermissionEnabled: settings.curtainIntermissionMode !== 'off',
          resolveCurtainEntry: () =>
            curtainPool.resolveEntryForPod(settings, getCurrentVideoContext()),
        },
        onSkip: () => onSkipSuccess('auto'),
      };
    }

    function applyEffectiveRuntimeState(): void {
      const enabledNow = isEffectiveEnabled();
      if (!enabledNow) {
        clearManualEscalationTimers();
        if (toastWatchTimer) {
          clearInterval(toastWatchTimer);
          toastWatchTimer = null;
        }
        toastActive = false;
        try { hideToast(); } catch { /* non-critical */ }
      }
      updatePlayerObserverConfig(getObserverConfig());
      updateIdlePromptWatcher({ enabled: enabledNow && settings.autoDismissPausePrompt });
    }

    activeChannel = extractActiveChannel();
    activeVideoTitle = extractActiveVideoTitle();
    activeNextPlaylistTitle = extractNextPlaylistTitle();
    notifyBackgroundChannelState();
    startPlayerObserver(getObserverConfig());
    startIdlePromptWatcher({ enabled: isEffectiveEnabled() && settings.autoDismissPausePrompt });
    const inPlaylistInit = new URLSearchParams(location.search).has('list');
    if (
      !activeChannel ||
      !activeChannel.avatarUrl ||
      !activeVideoTitle ||
      (inPlaylistInit && !activeNextPlaylistTitle)
    ) {
      refreshActiveChannel({ withRetry: true, suppressRuntimeSync: true });
    }

    // --- SPA navigation: re-initialize when YouTube navigates ---
    onYouTubeNavigate(() => {
      // Clean up any ongoing toast, escalation timer, or ad effects
      clearManualEscalationTimers();
      if (toastWatchTimer) {
        clearInterval(toastWatchTimer);
        toastWatchTimer = null;
      }
      toastActive = false;
      try { hideToast(); } catch { /* non-critical */ }

      // Stop observer & restore any active ad effects BEFORE resetting state
      const previousKey = activeChannel?.key ?? null;
      curtainPool.cancelVideoPrefetch();
      activeVideoId = extractActiveVideoId();
      stopAutoSkip();
      stopIdlePromptWatcher();
      resetAdEffectsState();
      void curtainPool.warm(settings);
      refreshActiveChannel({
        withRetry: true,
        previousKey,
        suppressRuntimeSync: true,
      });
      startPlayerObserver(getObserverConfig());
      startIdlePromptWatcher({ enabled: isEffectiveEnabled() && settings.autoDismissPausePrompt });
    });

    // --- Live settings sync (respects both sync and device-local storage modes) ---
    subscribeSettingsChanges((nextSettings) => {
      settings = nextSettings;
      notifyBackgroundChannelState();
      void curtainPool.warm(settings).then(() => {
        curtainPool.scheduleVideoPrefetch(settings, getCurrentVideoContext());
      });
      applyEffectiveRuntimeState();
    });
  },
});
