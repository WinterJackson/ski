# Changelog

All notable changes to Ski Extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [1.0.6] - 2026-12-03

### Added
- **Blackout Curtain Intermission Facts (`offlinePack` + `curtainValidator` + `adEffects`)**:
  - Built-in **1,000-fact offline curated pack** (verified facts balanced across 8 topics: `science`, `space`, `tech`, `history`, `animals`, `music`, `geography`, `wordplay`), all validated to **5–15 words** as crisp single sentences
  - Added left-aligned blackout curtain fact display (`[data-ytc-cf]`) rendered in offline-bundled **Big Shoulders Display** (`fonts/BigShouldersDisplay-Latin.woff2`), with container-query padding clear of top-left channel branding, bottom-left playlist footer, and the elevated bottom-right Skip button (auto-hidden on tiny players below `360px` wide / `220px` tall)
- **Low-Footprint Anti-Detection Hardening (`detector` + `observer` + `bridge` + `adEffects`)**:
  - Switched `moviePlayer.skipAd()` and `video.currentTime` escalation strictly to staged fallbacks when primary DOM button clicks leave the ad active
  - Added randomized `±25%` button click coordinate jitter and a modest `150–400 ms` Auto-Skip reaction jitter while keeping `0 ms` blackout curtain & mute engagement
  - Replaced `window.__skiLoaded` / fixed event names in `public/ski-main.js` with a non-enumerable `Symbol` guard and per-session randomized CustomEvent names, enabled Chrome MV3 `use_dynamic_url: true` on `web_accessible_resources`, and replaced `ski-*` DOM markers on `#movie_player` with neutral `_ytc-*` / `data-ytc-*` identifiers
  - Strict **ad-pod session locking**: picks one fact per entire ad break (`effectsSessionActive: false -> true`) and holds it steady across consecutive ads (`Ad 1` → `Ad 2`) until the break ends
- **Optional Multi-Provider AI & Video-Context Facts (`aiProvider` + `aiStorage` + `curtainPool`)**:
  - Supports **Offline Only** (default, zero network requests), **Chrome On-Device AI (`LanguageModel`)**, **Google Gemini API Key** (with automatic `404` model auto-discovery), or **OpenAI API Key** using strict `optional_host_permissions` / `optional_permissions` prompted only on user request
  - API keys and generated caches stay isolated strictly in `browser.storage.local` (`ski_ai_config`, `ski_ai_cache`, `ski_video_ai_cache`) — never synced to `storage.sync` and never exported in JSON backups
  - Supports user-selectable presets, up to 5 custom typed AI topics, an optional 180-character extra topic & tone prompt applied to both topic batches and standby video facts, and opt-in **Channel & video facts**: opening pre-roll ads display a local short fact at `0 ms`, while connected AI prepares 10 standby facts after video metadata settles for subsequent mid-roll pods on that video (no repeats until all 10 are used)
- **Options UI & Privacy Policy**:
  - Added **Blackout Intermission & AI** section in Options with mode selector, topic chip picker, custom topic input, **Save & Test Connection**, **Refresh AI Batch**, and **Disconnect & Clear Key**
  - Updated `PRIVACY.md` and `README.md` with full transparency on optional runtime permissions and BYOK privacy isolation

## [1.0.5] - 2026-12-03

### Added
- **Creator Allowlist ("Don't Skip on Favorite Channels")**:
  - Added `src/content/channel.ts` to extract canonical `@handle` / `/channel/...` IDs and display names across Desktop, Mobile (`m.youtube.com`), and Shorts (`[is-active]`) without requiring additional browser permissions
  - Added one-click **"Support this channel"** toggle card in the toolbar Popup and a full Allowlisted Channels manager (`Add` / `Remove`) in Options
  - Automatically pauses Auto-Skip, hotkey skipping, Auto-Mute, and blackout dimming on allowlisted creators, and tints that specific tab's toolbar badge green (`SUP`) in `background.ts`
- **Profile Sync Decoupling & JSON Backup/Restore**:
  - Added **"Sync settings across devices"** toggle in Options (`ski_sync_enabled` + `ski_local_settings` in `browser.storage.local`) so individual devices (TVs, HTPCs, un-synced browsers) can run independent settings without affecting synced desktop profiles
  - Added **Export JSON** (`ski-settings-v1` schema) and **Import JSON** buttons with strict field validation (`parseImportedSettings()`) in Options
- **Auto-Dismiss "Continue watching?" Idle Prompts**:
  - Added `src/content/idlePrompt.ts` + opt-in toggle in Options to click `Yes` on YouTube's idle `yt-confirm-dialog-renderer` / `tp-yt-paper-dialog` pause prompt and resume playback safely (ignores destructive confirmation dialogs and enforces a 1500ms cooldown)
- **Playwright Real-Browser CSS & Compositing E2E Suite (`tests/e2e/`)**:
  - Tests real Chromium and Firefox stacking contexts, `pointer-events: none` ancestors, `document.elementFromPoint()`, real PNG pixel compositing, `dimOpacity`, `.ytp-ad-action-interstitial` white cards, Auto-Skip isolation, responsive two-corner curtain overlays, and idle prompt handling
- **Responsive Two-Corner Blackout Curtain Overlay (`adEffects.ts` + `channel.ts`)**:
  - Top-left corner displays only the circular channel profile image (falling back to a subtle circular monogram if unavailable) alongside the active video title and channel name
  - Bottom-left corner displays only the circular vector Ski logo alongside the next video title in the playlist queue (hiding the next title when not in a playlist) with container-query sizing (`cqmin`/`cqw`) across compact miniplayers, mobile/Shorts, desktop, and fullscreen
- **Wider Popup & Full-Tab Options Layouts**:
  - Expanded the toolbar Popup width (`440px`) and card/toggle spacing, and enabled `manifest.open_in_tab: true` with an `860px` container and roomier card/row spacing for the Options page
- **ESLint 9 Config & Upgraded CI / Tag Release Workflows**:
  - Added flat `eslint.config.js` with TypeScript-ESLint and updated `.github/workflows/ci.yml` + `release.yml` to gate on `compile`, `lint`, `test`, and `test:e2e`, and publish `SHA256SUMS.txt` alongside release ZIPs

## [1.0.4] - 2026-12-01

### Added
- **Solid Blackout Curtain & Blackout Opacity Slider** (`dimOpacity`, `10%–100%`, default `100%` solid `#000000`): dual `::after` + dedicated `<div data-ski-curtain="true">` overlay with live opacity slider in Options and quick **Dim Ads** toggle in the toolbar Popup
- **Mobile Web (`m.youtube.com`), Shorts (`/shorts/...`), and Smart TV (`youtube.com/tv`) Support**:
  - Added `src/shared/device.ts` with per-device local initialization (`ski_device_autoskip_init` in `browser.storage.local`) so phones, tablets (even in Desktop-site mode), and Smart TV browsers default **Auto-Skip** to `ON` on first run even on synced accounts, while touchscreen laptops remain in Manual mode
  - Responsive popup width (`280px–360px`), 10-foot Smart TV toast scaling with safe overscan margins, and D-Pad `:focus-visible` styling
  - Smart TV remote control keys (`MediaTrackNext`, `MediaFastForward`, `ColorF0Red`–`ColorF3Blue`, and context-aware `Enter`/`OK`) via `event.key` fallback when `event.code` is empty
  - Leanback (`ytlr-*`) selectors, SPA navigation listeners (`state-navigateend`, `popstate`, `hashchange`, `navigatesuccess`), and extended 10s player-attach retry window

### Changed
- Prioritized `#shorts-player` on `/shorts` routes and `.html5-video-player:not(#inline-preview-player)` over outer `ytm-player` wrappers in `getPlayerElement()` and `ski-main.js`
- Mode-aware blackout stacking: **Auto-Skip Mode** locks the blackout curtain completely solid without elevating ad UI; **Manual Mode** keeps the Skip button elevated above the curtain while keeping full-player overlay and interstitial card backdrops hidden
- Moved hotkey listener to `window` capture phase with `stopImmediatePropagation()`, Shadow DOM target inspection (`composedPath()`), and faster 120ms escalation guarded by `!video.ended && video.readyState >= 2`

### Fixed
- Fixed Manual Mode Skip button visibility and hotkey clicks when YouTube overlay wrappers set `pointer-events: none` (`isVisible()` now checks `pointer-events: none` only on the button itself) or update countdown text via `characterData`
- Prevented post-ad `.ytp-ad-action-interstitial` thumbnail/website-link cards from showing a white background by adding interstitial containers to `isAdShowing()` (`querySelectorAll`), `AD_WRAPPER_SELECTORS`, and `adModuleObserver`
- Added `.ytp-ad-badge__text--clean-player` pod-counter matching (`MULTI_AD_HOLD_MS`) and `playerObserver` recovery if YouTube overwrites `player.className`
- Removed redundant ancestor `.click()` calls in `clickAllSkipElements()` that could corrupt Ad 1 → Ad 2 transitions

## [1.0.3] - 2026-12-01

### Added
- **Auto-Mute During Ads** (`muteAds`, enabled by default): silences `<video>` audio and syncs YouTube's speaker icon via `__ski_mute` (`moviePlayer.mute()` / `unMute()`) while ads play, restoring your exact pre-ad mute state afterward
- **Opaque Player Container Dimming** (`dimAds`, opt-in): renders a GPU-composited blackout curtain (`rgba(0, 0, 0, 0.95)`) over the entire player container (`#movie_player`, `.html5-video-player`, `ytm-player`, `.player-container`) to obscure ad video, banners, and controls while keeping the Skip button visible above the curtain in Manual Mode
- Mode-independent player observer (`startPlayerObserver()` / `updatePlayerObserverConfig()`) so Auto-Mute and Dimming work in both Manual Mode and Auto-Skip Mode without auto-clicking when `autoSkip` is off
- **Mute Ads** toggle in the toolbar Popup and **Mute ads automatically** / **Dim video during ads** toggles in Options

### Changed
- Immediate-Enter / Debounced-Exit session state machine in `adEffects.ts`: keeps audio muted and the player container opaquely dimmed continuously across consecutive ads (`Ad 1 of 2` → transition gap → `Ad 2 of 2`) until the final ad finishes, using adaptive pod-counter hold durations
- Excluded `#inline-preview-player` feed hover previews from `getPlayerElement()`
- Ordered `yt-navigate-finish` cleanup to run `stopAutoSkip()` before `resetAdEffectsState()` so muted ad audio is restored before session memory resets

### Fixed
- Eliminated startup hang and layout thrashing by coalescing `playerObserver` mutations via `requestAnimationFrame`, skipping `ski-ad-dim`-only class mutations, removing full-DOM `[class*="video-player"]` scans, and replacing `getComputedStyle()`/`getBoundingClientRect()` inside `isAdShowing()` with zero-layout active-overlay checks (eliminating false positives on persistent `.ytp-ad-module`/`.video-ads` wrappers)
- Guarded `ski-ad-dim` `classList` mutations and re-enforced `<video>.muted = true` if YouTube resets mute state when loading consecutive Ad 2

## [1.0.2] - 2026-11-28

### Added
- Scoped two-tier `MutationObserver` + `requestAnimationFrame` auto-skip engine for sub-16ms reaction time
- Realistic pointer/mouse event dispatch (`pointerdown` → `mousedown` → `pointerup` → `mouseup` → `click`)
- Full-title & exact-timestamp tooltips, 2-line title clamping, and scrollable 50-entry Activity Log in Options

### Changed
- Enforced strict human-mouse parity in Manual Mode (`1 keypress = 1 click` without background auto-clicking)
- Prioritized `#movie_player` over feed preview players via `getPlayerElement()` and scoped `seekAdVideoIfStillShowing()` fallback
- Hardened the master **Enable Ski** toggle across popup, options, background badge, and content script

### Fixed
- Fixed premature visibility matches on empty ovals, countdown numbers, and `pointer-events: none` / `hidden` placeholders
- Fixed double-counting and off-by-one stats on consecutive ads and post-ad companion cards
- Removed duplicate DOM `.click()` loops from `ski-main.js` that could clear button text during Ad 1 → Ad 2 transitions

## [1.0.0] - 2026-11-24

### Added
- Complete UI/UX redesign with light, dark, and system themes
- Quick-access toolbar popup with 20px rounded corners, auto-skip toggle, and live stats
- Self-healing 4-layer detection engine with 8 weighted heuristic signals
- Consecutive ad support (automatically handles Ad 1 of 2 and Ad 2 of 2)
- Touch device auto-detection with auto-skip default on mobile/tablets
- Enhanced stats dashboard: time saved calculation, daily/weekly breakdowns, and opt-in activity log
- High-resolution vector-crafted branded extension icons (16, 32, 48, 96, 128, 512px)
- Multi-language detection support across 30+ YouTube locales

### Changed
- Default hotkey changed to `Tab` for conflict-free keyboard navigation
- Time saved formatting now rolls up cleanly into days (`1d`, `2d`) for long-term power users

### Fixed
- Fixed double-counting bug on consecutive ads in auto-skip mode
- Fixed TOCTOU race condition in stats recording using promise-based serialization

## [0.1.0] - 2026-11-23

### Added
- Initial project scaffolding with WXT and TypeScript
- Content script with layered Skip button detection
- Configurable hotkey with modifier support (default: `Tab`)
- Typing-context guard (ignores hotkey in inputs, textareas, contenteditable)
- SPA navigation support via `yt-navigate-finish`
- Optional toast notification on successful skip
- Optional auto-skip mode (off by default)
- Options page with hotkey recorder and YouTube conflict warnings
- Skip counter
- Privacy-first design: no network requests, no data collection

