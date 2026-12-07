# Privacy Policy — Ski Extension

**Last updated:** 2026-12-03

## Summary

Ski Extension does **not** collect, track, sell, or monetize any personal data, and operates with **zero telemetry**. By default, Ski makes **zero network requests** — all ad skipping, muting, blackout dimming, and the built-in 1,000-fact intermission pack run 100% locally.

## What Ski Extension stores

| Data | Where | Purpose |
|------|-------|---------|
| Hotkey, auto-skip, mute/blackout & intermission topic preferences | `browser.storage.sync` (or `browser.storage.local` when sync is disabled) | Your preferences across devices or on one device |
| Skip counters & opt-in recent skip titles | `browser.storage.local` | Local statistics (never transmitted anywhere) |
| Optional AI provider settings, API keys & generated facts caches (`ski_ai_config`, `ski_ai_cache`, `ski_video_ai_cache`) | `browser.storage.local` only | Kept strictly on-device; never synced via `storage.sync` and never included in JSON backup exports |

## Optional AI Connections (Disabled by Default)

Inside Extension Options, you may optionally connect an AI generator for custom topic facts or per-video facts:

- **Offline Only (Default):** Uses the bundled 1,000-fact local pack. Zero network calls, zero extra permissions.
- **Chrome On-Device AI (Gemini Nano):** Uses Chrome's local `LanguageModel` API on your device. No network requests leave your browser.
- **Bring Your Own API Key (Google Gemini or OpenAI):**
  - Strictly opt-in and off by default. Host access to `generativelanguage.googleapis.com` or `api.openai.com` is requested only when you click **Save & Test Connection**.
  - Requests go **directly** from your browser to your selected provider (Ski operates no proxy or server).
  - Sends only your chosen topic keywords — and, only if you explicitly enable **Channel & video facts**, the active YouTube video title and channel name.
  - Subject to the privacy policy of your chosen AI provider (Google Gemini API or OpenAI API). You can disconnect and wipe keys/caches anytime with **Disconnect & Clear Key**.

## What Ski Extension does NOT do

- ❌ No analytics, telemetry, or tracking pixels
- ❌ No background network requests by default
- ❌ No Ski-operated servers or third-party data brokers
- ❌ No browsing history collection
- ❌ No cookies or remote code execution
- ❌ No data sold or monetized

## Permissions explained

| Permission | Why |
|-----------|-----|
| `storage` | Save preferences locally/sync and local AI config/caches |
| Host access to `youtube.com` | Detect/skip ads, manage audio mute, and render the player blackout curtain |
| Optional host access (`generativelanguage.googleapis.com`, `api.openai.com`) | Requested at runtime **only** if you connect your own Gemini or OpenAI API key |

## Open source

The complete source code is available at [github.com/WinterJackson/ski](https://github.com/WinterJackson/ski). You can read every line to verify these claims.

## Contact

If you have questions about privacy, open an issue on GitHub or contact the developer through the repository.

