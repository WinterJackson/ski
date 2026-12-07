<p align="center">
  <img src="public/icon/128.png" alt="Ski Extension Logo" width="96" height="96" style="border-radius: 20px; box-shadow: 0 8px 24px rgba(0,0,0,0.25);" />
</p>

<h1 align="center">Ski Extension</h1>

<p align="center">
  <strong>Fast, private, keyboard-only browser extension that clicks YouTube's own Skip Ad button the millisecond it appears.</strong>
</p>

<p align="center">
  <a href="https://github.com/WinterJackson/ski/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/WinterJackson/ski/ci.yml?branch=main&style=for-the-badge&logo=githubactions&logoColor=white&label=CI" alt="CI Status" /></a>
  <a href="https://github.com/WinterJackson/ski/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg?style=for-the-badge" alt="License" /></a>
  <img src="https://img.shields.io/badge/Chrome-Manifest_V3-34A853?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Chrome MV3" />
  <img src="https://img.shields.io/badge/Firefox-Supported-FF7139?style=for-the-badge&logo=firefoxbrowser&logoColor=white" alt="Firefox" />
  <img src="https://img.shields.io/badge/TypeScript-Ready-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Tests-149_Unit_%2B_12_E2E-success?style=for-the-badge" alt="Tests" />
  <a href="https://github.com/WinterJackson/ski/releases/tag/v1.0.6"><img src="https://img.shields.io/badge/Version-v1.0.6-3ea6ff?style=for-the-badge" alt="Version v1.0.6" /></a>
</p>

<p align="center">
  <a href="#-key-features">Key Features</a> •
  <a href="#-how-self-healing-works">Adaptive Self-Healing</a> •
  <a href="#-stats-dashboard">Stats Dashboard</a> •
  <a href="#-installation">Installation</a> •
  <a href="#-usage--options">Usage & Options</a> •
  <a href="#-architecture">Architecture</a> •
  <a href="#-security--privacy">Privacy</a> •
  <a href="#-development">Development</a>
</p>

---

## ⚡ Why Ski Extension?

Most tools that deal with ads use invasive tactics: injecting network filters, fast-forwarding video tracks to 16x, or running heavy background processes. These tricks routinely break, trigger anti-adblock countermeasures, and compromise browser performance.

**Ski Extension takes an honest, lightweight approach:**
1. It listens for your hotkey in the capture phase (or watches the player frame-debounced when Auto-Skip, Auto-Mute, or Dimming is enabled).
2. During ads, it optionally silences ad audio (`Auto-Mute`) and/or covers the player container with an opaque blackout curtain while keeping the native **Skip** button visible above it.
3. It detects YouTube's official **Skip Ad** button inside the video player and dispatches a realistic native click sequence.
4. **Nothing invasive touches the video stream.** Your player stays standard, stable, and compliant.

> [!TIP]
> **Zero telemetry, zero background network calls by default.** All ad skipping and the 1,000-line offline curtain pack run locally with zero runtime dependencies. Optional AI topic/video facts only connect when explicitly enabled in Options.

---

## ✨ Key Features

### Core Skip Engine
- ⌨️ **Single Hotkey Skip** — Tap your configured key (default: `Tab`) to instantly trigger YouTube's Skip button without moving the mouse.
- 🤖 **Optional Auto-Skip** — Opt-in two-tier `MutationObserver` + `requestAnimationFrame` observer that clicks the Skip button in <16ms the moment the countdown ends — no keypress needed.
- 🔁 **Consecutive Ad Handling** — Automatically handles back-to-back ads (Ad 1 of 2 → Ad 2 of 2). A single keypress skips Ad 1 and handles Ad 2 cleanly without double-counting. Works in both manual and auto-skip modes.
- 🔄 **Configurable Hotkey** — Change to any key or key combination (e.g., `Shift+S`, `X`, `Ctrl+.`) from the options page. Changes apply instantly across all YouTube tabs — no reload needed.

### Ad Comfort, Blackout & Device Support (v1.0.3 – v1.0.6)
- 🎭 **Blackout Curtain Intermission Facts & Optional AI (v1.0.6)** — Display centered `5–15` word verified facts during blackened ads using the bundled **1,000-fact offline pack** (across 8 topics) or connect optional **Chrome On-Device AI**, **Gemini API**, or **OpenAI API** (with custom typed topics, tone prompt guidance, and opt-in per-video standby facts for mid-roll pods). Keys stay strictly local; each ad break locks one steady fact across consecutive ads without flickering.
- ❤️ **Creator Allowlist ("Support Favorite Channels")** — One-click **"Support this channel"** toggle in the toolbar Popup (plus full handle manager in Options) pauses skipping, muting, and dimming on chosen creators and tints that tab's badge green (`SUP`).
- 🔄 **Per-Device Sync Toggle & JSON Backup** — Decouple individual browsers/TVs onto device-local storage without touching your synced profile, and export/import validated JSON setting backups offline.
- ▶️ **Auto-Dismiss "Continue watching?" Prompts** — Opt-in idle prompt watcher safely clicks **Yes** on YouTube's playback pause check during long playlists or music sessions (ignoring destructive dialogs).
- 🔇 **Auto-Mute During Ads** *(Default ON)* — Automatically silences `<video>` audio and syncs YouTube's speaker icon via the player's internal `mute()` / `unMute()` API while ads play, then restores your exact pre-ad mute state when the last ad finishes.
- 🌑 **Solid Opaque Blackout Curtain + Corner Context** *(Opt-in, 100% Solid Black Default)* — Covers the player container with a `#000` curtain (`10%–100%` opacity slider), displaying the circular creator avatar, video title, and channel name top-left and the circular Ski logo + next playlist video bottom-left with container-query responsiveness. In **Manual Mode**, the native **Skip** button stays elevated above the curtain; in **Auto-Skip Mode**, zero ad UI pierces the curtain.
- 📱 **Phones, Tablets, Shorts & Smart TVs** — Per-device first-run initialization (`ski_device_autoskip_init` in local storage) defaults **Auto-Skip** to `ON` on phones, tablets (even in Desktop-site mode), and Smart TV / Leanback browsers (`youtube.com/tv`), supports TV remote keys (`MediaTrackNext`, `ColorF0Red`, context-aware `Enter`/`OK`), scales toast UI for 10-foot viewing, and handles `#shorts-player` and slow cellular player loads.
- 🔗 **Uninterrupted Multi-Ad Continuity** — Immediate-Enter / Debounced-Exit hold state machine keeps audio muted and the blackout curtain active across consecutive ads (`Ad 1 of 2` → `Ad 2 of 2`) and post-ad `.ytp-ad-action-interstitial` cards until the final ad finishes.
- ⚡ **Zero-Reflow Frame Coalescing** — `playerObserver` coalesces player class mutations to at most once per animation frame (`requestAnimationFrame`), ignores `#inline-preview-player` hover previews, and performs zero layout reads during ad-state evaluation.

### Self-Healing Detection
- 🧠 **4-Layer Adaptive Detection Engine** — Uses learned selectors, known CSS selectors, multilingual text matching, and weighted heuristic scoring. If YouTube obfuscates or renames class names, Ski Extension identifies the button by text content, element type, position, and DOM context, then **learns and caches** the new selector automatically.
- 🌐 **30+ Language Detection** — Pre-configured with localized "Skip" strings across 30+ languages: English, German, French, Spanish, Portuguese, Italian, Dutch, Swedish, Finnish, Norwegian, Danish, Polish, Czech, Romanian, Hungarian, Greek, Russian, Ukrainian, Turkish, Arabic, Hebrew, Hindi, Thai, Vietnamese, Indonesian, Malay, Japanese, Korean, Chinese (Simplified & Traditional), Bengali, Tamil, and Swahili.
- 🛡️ **4-Strategy Ad Detection** — Detects ads via known class names, broader player selectors, visible ad overlay containers, and regex pattern matching on player classes. Survives YouTube renaming the `ad-showing` class.
- 🔁 **5-Layer Click Engine** — Direct button click → ancestor container click → shotgun all skip elements → main-world API dispatch → video seek fallback. Retries automatically until the ad is gone.

### Smart UI & UX
- 🛡️ **Typing-Context Guard** — Smart inspection ignores keypresses while you're typing in YouTube comments, search bars, textareas, inputs, or `contenteditable` elements. Also ignores IME composition.
- 🔄 **SPA Navigation Resilient** — Hooks into `yt-navigate-finish` to keep hotkey listeners and observers intact during long uninterrupted viewing sessions. Auto-skip re-attaches automatically with retry logic.
- 🎛️ **Modern Options Hub** — Dark-themed options panel with an interactive live hotkey recorder, modifier key combinations (Ctrl/Alt/Shift/Cmd), and YouTube shortcut conflict warnings.
- 🔔 **Subtle Shadow DOM Toast** — Optional non-intrusive on-screen notification confirming skips. Rendered inside a shadow root to avoid YouTube CSS conflicts. Waits until the ad is actually gone before showing.

### Stats & Activity
- 📊 **Stats Dashboard** — Track total ads skipped, estimated time saved, today/this week counters, and auto vs manual breakdown with a visual ratio bar.
- 📋 **Activity Log (Opt-in)** — Optionally record which videos had ads when you skipped, with timestamps and skip method. Data stays on your device — never sent anywhere. Clear history with one click.
- ⏱️ **Time Saved Estimate** — See how much time you've saved (~15s per skipped ad), formatted as hours and minutes.

---

## 🧠 How Self-Healing Works

YouTube regularly rolls out A/B tests and updates that rename player classes (`.ytp-skip-ad-button` ➔ `.ytp-ad-skip-button-modern` ➔ dynamic hash classes). Ski Extension prevents breakage through an intelligent, multi-stage detection engine:

```mermaid
flowchart TD
    Start["Hotkey Pressed / Auto-Skip Trigger"] --> AdCheck{"Is Player in Ad State?<br/>(4-strategy ad detection)"}
    AdCheck -- No --> Exit["Do nothing (Return)"]
    AdCheck -- Yes --> L1["Layer 1: Learned Selectors Cache<br/>(Validated against skip text)"]
    
    L1 -- Found --> Click["5-Layer Click Engine ✅"]
    L1 -- Not Found --> L2["Layer 2: Known CSS Selectors<br/>(15 selectors, newest first)"]
    
    L2 -- Found --> Click
    L2 -- Not Found --> L3["Layer 3: Structural & Multilingual Text Match<br/>(button + role=button + links in 30+ languages)"]
    
    L3 -- Found --> Learn["Learn Individual Classes → Cache"] --> Click
    L3 -- Not Found --> L4["Layer 4: Heuristic Scoring Engine<br/>(8 weighted signals on ALL interactive elements)"]
    
    L4 -- "Score ≥ 0.55" --> Learn
    L4 -- "Score < 0.55" --> Fallback["Log diagnostic (ad may be unskippable)"]
```

### Heuristic Scoring Signals

When known classes fail, the engine inspects all candidate interactive elements (`<button>`, `[role="button"]`, `<a>`, `[tabindex]`) in the player and scores them across 8 weighted signals:

| Signal | Weight | Logic |
| :--- | :---: | :--- |
| **Skip Text Match** | `30%` | Exact or fuzzy match against 30+ language translations of "Skip" — the dominant signal |
| **Spatial Position** | `15%` | Verifies bottom-right quadrant positioning in player bounds |
| **Ad Ancestry** | `13%` | Inspects parent tree (8 levels) for ad overlay containers and module slots |
| **Class Hint** | `12%` | Checks class ancestry for `skip` or `ad` substrings |
| **Element Type** | `10%` | `<button>` and `role="button"` score higher than `<a>` or generic elements |
| **Text Length** | `10%` | Favors compact, action-like text labels (≤ 20 chars) |
| **Aria / Title Label** | `5%` | Bonus for having an accessibility descriptor |
| **Element Size** | `5%` | Skip buttons have a reasonable clickable area (1,000–20,000 px²) |

> [!IMPORTANT]
> **Nuclear obfuscation test:** Even with ALL class names fully randomized, no aria-label, and no recognizable patterns anywhere in the DOM hierarchy, the heuristic scores **0.69** (above the 0.55 threshold) — finding the skip button purely by text content and element type.

### Selector Learning

When the heuristic or text match discovers a skip button, the extension **learns individual distinctive classes** (not the full class list) and persists them to `chrome.storage.local`. This means:
- If YouTube adds or removes one class on the skip button, the other learned classes still match.
- Learned selectors are tried first on subsequent pages (Layer 1), making detection near-instant.
- Up to 10 selectors are cached, oldest pruned first.

---

## 📊 Stats Dashboard

The options page includes a rich stats dashboard that updates in real time:

| Metric | Description |
| :--- | :--- |
| **Ads Skipped** | Total lifetime count of successfully skipped ads |
| **Time Saved** | Estimated time saved (~15 seconds per ad), formatted as hours and minutes |
| **Today / This Week** | Rolling counters for daily and 7-day skip activity |
| **Manual vs Auto** | Breakdown of hotkey-triggered vs auto-skip-triggered skips, with visual ratio bar |
| **Activity Log** | Opt-in recent history showing video title, skip method, and time ago (last 50 entries) |

> [!NOTE]
> The Activity Log is **off by default**. Enable "Track recent activity" in options to start recording. All data stays on your device and can be cleared with one click.

---

## 📦 Installation

### Load Unpacked (Chrome / Brave / Edge / Chromium)
1. Clone the repository:
   ```bash
   git clone https://github.com/WinterJackson/ski.git
   cd ski/ski
   ```
2. Build the production bundle:
   ```bash
   pnpm install
   pnpm build
   ```
3. Open `chrome://extensions` in your browser.
4. Enable **Developer mode** (toggle in top-right corner).
5. Click **Load unpacked** and select the `.output/chrome-mv3` directory.

### Temporary Add-on (Firefox)
1. Build the Firefox bundle:
   ```bash
   pnpm build:firefox
   ```
2. Navigate to `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on...** and select any file inside `.output/firefox-mv2/` (e.g., `manifest.json`).

### 📱 Android (Firefox / Kiwi Browser)

Ski Extension works on Android through browsers that support extensions:

- **Firefox for Android** — Install from [Firefox Add-ons (AMO)](https://addons.mozilla.org/firefox/addon/ski-extension/). Auto-skip is enabled by default on touch devices since there's no keyboard.
- **Kiwi Browser** — A Chromium-based Android browser with extension support. Load the Chrome MV3 build as an unpacked extension just like on desktop.

> [!NOTE]
> **On touch devices**, Ski Extension automatically detects that no keyboard is present and enables auto-skip by default. If you connect a Bluetooth keyboard, the hotkey works alongside auto-skip — no mode switching needed.

---

## 🎮 Usage & Options

1. Open any YouTube video with an ad.
2. As soon as the countdown finishes and the **Skip Ad** button appears, press your hotkey (default: **`Tab`**).
3. The ad skips immediately.

### Customizing Your Hotkey
- Right-click the Ski Extension icon in your browser toolbar and choose **Options** (or open the extensions page).
- Click **Change** in the Hotkey recorder and press your desired key or combination (e.g., `Shift + S`, `X`, `Ctrl + .`).
- The recorder will alert you if your chosen key clashes with YouTube default shortcuts (like `K` for pause, `J`/`L` for seek, or `F` for fullscreen).
- Changes take effect immediately — no page reload needed.
- Click **Reset to default** to restore the `Tab` key.

### Auto-Skip Mode
- Toggle **Auto-skip ads** in the Popup or Options page to enable automatic skipping.
- **On phones, tablets, and Smart TVs**, auto-skip is enabled by default on first run per physical device (even on synced profiles) so touch and TV-remote users never need to configure anything.
- When enabled, Ski Extension uses a frame-debounced `MutationObserver` on the player's `class` attribute plus a scoped ad-module observer (`requestAnimationFrame` + 500ms safety fallback) to click the Skip button the instant it becomes clickable.
- **Consecutive ads** (`Ad 1 of 2` → `Ad 2 of 2`) are handled automatically with button-identity cooldowns so Ad 2 is clicked immediately without double-counting.
- Stops watching after 30 seconds for unskippable ads to avoid unnecessary CPU usage.
- The hotkey and auto-skip work **simultaneously** — if a keyboard is connected to a tablet or TV, both are active.

### Auto-Mute & Solid Blackout Curtain
- **Mute Ads** (on by default) silences ad audio in both Manual Mode and Auto-Skip Mode, syncs YouTube's speaker icon, and restores your exact pre-ad mute state only after the final consecutive ad ends. Toggle it anytime from the toolbar Popup or Options page.
- **Dim video during ads** (opt-in via Popup or Options) covers the entire player container and post-ad interstitial cards with a **100% solid black curtain by default**, customizable from **10% to 100%** opacity in Options. In Manual Mode, only the native **Skip** button stays bright and clickable above the curtain; in Auto-Skip Mode, the entire ad player stays blacked out.
- Turning off **Enable Ski**, **Mute Ads**, or **Dim video during ads** mid-ad (or navigating to another video) restores audio and removes dimming immediately.

### Activity Log
- Toggle **Track recent activity** in the options page.
- When enabled, records the video title, skip method (manual/auto), and timestamp for each skip.
- Data is stored locally on your device — never transmitted anywhere.
- Shows up to 20 recent entries with relative timestamps ("3h ago", "yesterday").
- Use **Clear history** to wipe all activity data.

---

## 🏗️ Architecture

```
ski/
├── entrypoints/
│   ├── background.ts           # Service worker (onboarding, badge state sync)
│   ├── content.ts              # Content script entry point (hotkey, observers, toast, navigation)
│   ├── popup/                  # Quick-access toolbar popup (master, auto-skip, mute toggles & stats)
│   └── options/                # Options interface (HTML + TypeScript + CSS)
│       ├── index.html          # Stats dashboard, hotkey recorder, toggles
│       ├── main.ts             # Settings persistence, stats rendering, activity log
│       └── style.css           # Light/Dark/System themes, stat cards, breakdown bars
├── src/
│   ├── content/
│   │   ├── adEffects.ts        # Auto-Mute + opaque container dimming & consecutive-ad hold
│   │   ├── channel.ts          # Creator @handle / channel ID extraction (Desktop/Mobile/Shorts)
│   │   ├── selectors.ts        # 18+ CSS selectors, 30+ language strings, aria patterns
│   │   ├── detector.ts         # 4-layer detection, 8-signal heuristic, realistic click engine
│   │   ├── hotkey.ts           # Keyboard event evaluator & typing guard
│   │   ├── idlePrompt.ts       # Opt-in "Continue watching?" idle prompt dismissal
│   │   ├── observer.ts         # SPA route listener & rAF-coalesced two-tier observers
│   │   └── toast.ts            # Non-intrusive shadow DOM confirmation toast
│   └── shared/
│       ├── device.ts           # Phone, tablet & Smart TV auto-skip defaults + local device init
│       ├── settings.ts         # Settings schema, sync/local storage, backup, allowlist & stats
│       └── keycombo.ts         # Hotkey serializer, parser, & code/key mapper
├── public/
│   ├── ski-main.js             # Main-world helper (moviePlayer.skipAd() & mute/unMute() sync)
│   └── icon/                   # Extension branding icons (16, 32, 48, 96, 128, 512px)
├── tests/
│   ├── fixtures/
│   │   └── player-states.ts    # DOM fixtures including nuclear obfuscation tests
│   ├── e2e/                    # Playwright real-browser Chromium & Firefox compositing specs
│   └── unit/                   # 132 automated unit & fixture tests across 9 suites
├── eslint.config.js            # ESLint 9 flat TypeScript configuration
├── playwright.config.ts        # Cross-browser Chromium & Firefox Playwright configuration
├── wxt.config.ts               # WXT cross-browser framework configuration
├── vitest.config.ts            # Unit test runner configuration
└── package.json
```

### Module Responsibilities

| Module | Lines | Responsibility |
| :--- | :---: | :--- |
| `detector.ts` | ~755 | Core detection engine: zero-layout `isAdShowing()`, `findSkipButton()`, `discoverSkipButton()`, `clickSkipButton()`, selector learning, heuristic scoring |
| `observer.ts` | ~420 | Frame-coalesced `playerObserver`, scoped `adModuleObserver`, SPA navigation hooks, consecutive-ad auto-skip state machine |
| `settings.ts` | ~350 | Settings & stats types, `recordSkip()`, `loadStats()`, formatters, validators |
| `content.ts` | ~310 | Wiring: loads settings, attaches keydown handler, manages observer config, steady toast lifecycle, video title capture |
| `adEffects.ts` | ~275 | Auto-Mute + opaque `::after` blackout curtain CSS & Immediate-Enter / Debounced-Exit consecutive-ad hold |
| `selectors.ts` | ~180 | All CSS selectors, 30+ language skip strings, aria-label patterns, ad container selectors |
| `ski-main.js` | ~40 | Main-world helper: invokes `moviePlayer.skipAd()` and syncs `moviePlayer.mute()` / `unMute()` |

---

## 🔒 Security & Privacy

Ski Extension follows strict privacy-first guidelines:

- **No Remote Code**: Complies with Chrome MV3 security policies. All logic ships within the verified build package.
- **Minimal Permissions**: Demands only `storage` for user settings and host permissions for `youtube.com`, `m.youtube.com`, and `youtube-nocookie.com`.
- **Zero Analytics or Tracking**: No Google Analytics, no telemetry, no cookies, no Sentry, and no phone-home servers.
- **Local-Only Stats**: Skip counts and activity logs are stored exclusively in `chrome.storage.local` on your device. Never transmitted.
- **Opt-In Activity Log**: Video title recording is off by default. When enabled, data stays local and can be cleared with one click.
- **Audit-Ready**: 100% open source under the MIT License. Read [PRIVACY.md](PRIVACY.md) for full disclosure.

---

## 📱 Platform Support

| Platform | Status | Notes |
| :--- | :---: | :--- |
| Chrome / Brave / Edge / Opera (Desktop) | ✅ | Chrome MV3 build |
| Firefox (Desktop) | ✅ | Firefox MV2 build |
| Firefox for Android | ✅ | Auto-skip default ON, responsive UI |
| Kiwi Browser / Mobile Chromium | ✅ | Chrome MV3 build works with Auto-Skip ON |
| Smart TV / HTPC Browsers (`youtube.com/tv`) | ✅ | Auto-Skip default ON, remote keys, 10-foot TV UI |
| YouTube Shorts (`/shorts/...`) | ✅ | Dedicated `#shorts-player` detection |
| Embedded YouTube (`youtube-nocookie.com`) | ✅ | `allFrames: true` covers iframes |
| YouTube Mobile App (Android/iOS) | ❌ | Native app — no extension API available |
| Chrome on Android/iOS | ❌ | Google does not support extensions on mobile Chrome |
| Native Smart TV Apps (Tizen / webOS / Android TV App) | ❌ | Native TV app — no WebExtension runtime |

---

## 💻 Development

### Prerequisites
- Node.js `v20+` or `v22+`
- `pnpm` (recommended)

### Commands

| Command | Description |
| :--- | :--- |
| `pnpm dev` | Starts dev server with live hot-reloading in Chrome |
| `pnpm dev:firefox` | Starts dev server targeting Firefox |
| `pnpm test` | Runs complete Vitest test suite (132 unit & fixture tests) |
| `pnpm test:e2e` | Runs Playwright Chromium & Firefox real-browser CSS/compositing specs |
| `pnpm test:watch` | Runs Vitest in interactive watch mode |
| `pnpm test:coverage` | Runs tests with V8 code coverage report |
| `pnpm lint` | Runs ESLint 9 across all TypeScript sources and tests |
| `pnpm compile` | Runs TypeScript type checker (`tsc --noEmit`) |
| `pnpm build` | Compiles optimized Chrome MV3 bundle into `.output/chrome-mv3` |
| `pnpm build:firefox` | Compiles Firefox MV2 bundle into `.output/firefox-mv2` |
| `pnpm zip` | Packages production distribution archive for Chrome Web Store |
| `pnpm zip:firefox` | Packages distribution zip + source zip for Firefox AMO |

### Test Coverage

| Test File | Tests | Coverage |
| :--- | :---: | :--- |
| `detector.test.ts` | 46 | Detection layers, zero-layout ad detection, interstitials, pointer-events, heuristic scoring, nuclear obfuscation, multilingual, role=button, click engine |
| `settings.test.ts` | 23 | Validation, allowlist normalization, JSON export/import, sync-vs-local isolation, opacity clamping, conflict detection, counters |
| `keycombo.test.ts` | 15 | Serialization, parsing, formatting, round-trips, `event.key` TV remote fallback, modifier matching |
| `hotkey.test.ts` | 12 | Key matching, typing guard, repeat suppression, TV remote keys, modifier combos |
| `adEffects.test.ts` | 11 | Auto-mute, solid blackout curtain & opacity, Manual Skip elevation, interstitial handling, corner overlays, multi-ad continuity |
| `observer.test.ts` | 8 | Frame-coalesced class observer, `className` overwrite recovery, Manual/Auto-Skip isolation, multi-ad continuity |
| `channel.test.ts` | 9 | Desktop, Mobile (`ytm`), and Shorts (`[is-active]`) creator, title, avatar & playlist extraction + ad link exclusion |
| `device.test.ts` | 4 | Phone/tablet/touchscreen-laptop separation, Desktop-site tablet detection, touchless Android TV, per-device local defaults |
| `idlePrompt.test.ts` | 4 | Continue-watching prompt auto-dismiss, closed wrapper guard, cooldown enforcement, destructive dialog exclusion |
| **Playwright (`tests/e2e/`)** | **5 × 2 browsers** | Real Chromium & Firefox CSS compositing (`elementFromPoint`), pixel verification, interstitial cards, Auto-Skip lock, responsive corner overlays & idle prompt |
| **Total** | **132 unit + 10 E2E runs** | |

---

## 🤝 Contributing & Bug Reports

When YouTube pushes an interface update that evades detection, help us patch it in minutes:

1. Open an issue using our [Hotkey Stopped Working](https://github.com/WinterJackson/ski/issues/new?template=hotkey-stopped-working.yml) template.
2. Include your browser version and YouTube UI language.
3. PRs adding new language translations or fixtures are warmly welcomed!

---

## 📄 License

Licensed under the [MIT License](LICENSE).  
Crafted with precision by **[Winter Jackson](https://github.com/WinterJackson)**, under [Xinteck Digital Solutions](https://xinteck.co.ke/).
