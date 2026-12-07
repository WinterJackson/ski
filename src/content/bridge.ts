export interface BridgeEvents {
  skipEvent: string;
  muteEvent: string;
}

function randomToken(prefix: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(6);
      crypto.getRandomValues(bytes);
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      return `${prefix}${hex}`;
    }
  } catch {
    // Fallback below
  }
  return `${prefix}${Math.random().toString(36).slice(2, 10)}`;
}

let sessionEvents: BridgeEvents | null = null;

/**
 * Returns randomized per-page-load CustomEvent names shared between the
 * content script and injected main-world helper.
 */
export function getBridgeEvents(): BridgeEvents {
  if (!sessionEvents) {
    sessionEvents = {
      skipEvent: randomToken('_evs_'),
      muteEvent: randomToken('_evm_'),
    };
  }
  return sessionEvents;
}

export function dispatchSkipFallbackEvent(): void {
  try {
    document.dispatchEvent(new CustomEvent(getBridgeEvents().skipEvent));
  } catch {
    // Non-critical
  }
}

export function dispatchMuteBridgeEvent(muted: boolean): void {
  try {
    document.dispatchEvent(new CustomEvent(getBridgeEvents().muteEvent, { detail: { muted } }));
  } catch {
    // Non-critical — direct video.muted still works
  }
}

