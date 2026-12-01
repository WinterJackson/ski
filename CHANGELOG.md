# Changelog

All notable changes to Ski Extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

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

