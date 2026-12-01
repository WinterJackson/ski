/**
 * Hotkey module — key matching and typing-context guard.
 *
 * - Listens in the capture phase so YouTube's handlers cannot swallow the key.
 * - Uses event.code for layout independence.
 * - Skips when the target is an input, textarea, select, or contenteditable.
 * - Ignores event.repeat to prevent double clicks.
 */

import type { SkiSettings } from '../shared/settings';
import { matchesKeyCombo, resolveEventKeyCode } from '../shared/keycombo';

/** Elements where keystrokes should be treated as typing, not shortcuts */
const TYPING_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const TV_DEDICATED_SKIP_KEYS = new Set(['MediaTrackNext', 'ColorF0Red']);

/**
 * Check if the event target is a typing context (input, textarea,
 * contenteditable, etc.) where the hotkey should be ignored.
 */
export function isTypingContext(event: KeyboardEvent): boolean {
  const composed = typeof event.composedPath === 'function' ? event.composedPath()[0] : undefined;
  const target = (composed instanceof HTMLElement ? composed : event.target) as HTMLElement | null;
  if (!target) return false;

  // Standard form elements
  if (TYPING_TAGS.has(target.tagName)) return true;

  // contenteditable elements (comments, rich text editors)
  // Check both the property and attribute — jsdom doesn't always reflect the property
  if (target.isContentEditable || target.getAttribute('contenteditable') === 'true') return true;

  // IME composition in progress
  if (event.isComposing) return true;

  return false;
}

/**
 * Check if a keyboard event matches the configured hotkey.
 */
export function matchesHotkey(event: KeyboardEvent, settings: SkiSettings): boolean {
  return matchesKeyCombo(event, {
    code: settings.keyCode,
    ctrlKey: settings.ctrlKey,
    altKey: settings.altKey,
    shiftKey: settings.shiftKey,
    metaKey: settings.metaKey,
  });
}

function matchesTVRemoteSkip(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return false;
  const key = resolveEventKeyCode(event);
  if (TV_DEDICATED_SKIP_KEYS.has(key)) return true;

  if (key === 'Enter' || key === 'Select') {
    const active = document.activeElement as HTMLElement | null;
    if (!active || active === document.body || active === document.documentElement) return true;
    const tag = active.tagName;
    // Allow Enter/Select when focus is inside the player rather than an external menu link/button
    if (tag !== 'A' && tag !== 'BUTTON' && active.getAttribute('role') !== 'button') {
      return true;
    }
    return Boolean(active.closest('#movie_player, #shorts-player, .html5-video-player, ytm-player, ytlr-player'));
  }

  return false;
}

/**
 * Determine if a keyboard event should trigger a skip attempt.
 * Returns true only if:
 * - The key matches the configured hotkey (or TV remote skip key in TV mode)
 * - It's not a repeat event
 * - The user is not typing
 */
export function shouldTriggerSkip(
  event: KeyboardEvent,
  settings: SkiSettings,
  isTVMode = false,
): boolean {
  // Don't trigger on held keys
  if (event.repeat) return false;

  // Don't trigger while typing
  if (isTypingContext(event)) return false;

  // Check configured hotkey, or TV remote navigation/media skip keys in TV mode
  return matchesHotkey(event, settings) || (isTVMode && matchesTVRemoteSkip(event));
}

