/**
 * Parse, serialize, and compare key combinations.
 * Uses event.code for layout independence.
 */

export interface KeyCombo {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/** Serialize a key combo to a human-readable string like "Ctrl+Shift+KeyA" */
export function serializeKeyCombo(combo: KeyCombo): string {
  const parts: string[] = [];
  if (combo.ctrlKey) parts.push('Ctrl');
  if (combo.altKey) parts.push('Alt');
  if (combo.shiftKey) parts.push('Shift');
  if (combo.metaKey) parts.push('Meta');
  parts.push(formatKeyCode(combo.code));
  return parts.join('+');
}

/** Parse a serialized key combo string back into a KeyCombo */
export function parseKeyCombo(str: string): KeyCombo {
  const parts = str.split('+');
  const code = parts[parts.length - 1] ?? '';
  return {
    code: unformatKeyCode(code),
    ctrlKey: parts.includes('Ctrl'),
    altKey: parts.includes('Alt'),
    shiftKey: parts.includes('Shift'),
    metaKey: parts.includes('Meta'),
  };
}

/**
 * Resolve a stable key identifier from a KeyboardEvent.
 * Uses event.code for layout independence, falling back to event.key when
 * event.code is empty (common for Android TV / Smart TV remote hardware keys).
 */
export function resolveEventKeyCode(event: KeyboardEvent): string {
  return event.code && event.code.length > 0 ? event.code : event.key;
}

/** Check if a keyboard event matches a key combo */
export function matchesKeyCombo(event: KeyboardEvent, combo: KeyCombo): boolean {
  return (
    resolveEventKeyCode(event) === combo.code &&
    event.ctrlKey === combo.ctrlKey &&
    event.altKey === combo.altKey &&
    event.shiftKey === combo.shiftKey &&
    event.metaKey === combo.metaKey
  );
}

/** Create a KeyCombo from a KeyboardEvent */
export function keyComboFromEvent(event: KeyboardEvent): KeyCombo {
  return {
    code: resolveEventKeyCode(event),
    ctrlKey: event.ctrlKey,
    altKey: event.altKey,
    shiftKey: event.shiftKey,
    metaKey: event.metaKey,
  };
}

/** Format a key code for display (e.g., "KeyA" → "A", "Period" → ".") */
export function formatKeyCode(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);

  const map: Record<string, string> = {
    Period: '.',
    Comma: ',',
    Slash: '/',
    Backslash: '\\',
    BracketLeft: '[',
    BracketRight: ']',
    Semicolon: ';',
    Quote: "'",
    Backquote: '`',
    Minus: '-',
    Equal: '=',
    Space: 'Space',
    Enter: 'Enter',
    Escape: 'Esc',
    Backspace: 'Backspace',
    Tab: 'Tab',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    MediaTrackNext: 'Next Track',
    MediaFastForward: 'Fast Forward',
    ColorF0Red: 'Red Button',
    ColorF1Green: 'Green Button',
    ColorF2Yellow: 'Yellow Button',
    ColorF3Blue: 'Blue Button',
    Select: 'OK',
  };
  return map[code] ?? code;
}

/** Convert a formatted key name back to a code */
function unformatKeyCode(formatted: string): string {
  if (formatted.length === 1 && formatted >= 'A' && formatted <= 'Z') return `Key${formatted}`;
  if (formatted.length === 1 && formatted >= '0' && formatted <= '9') return `Digit${formatted}`;

  const reverseMap: Record<string, string> = {
    '.': 'Period',
    ',': 'Comma',
    '/': 'Slash',
    '\\': 'Backslash',
    '[': 'BracketLeft',
    ']': 'BracketRight',
    ';': 'Semicolon',
    "'": 'Quote',
    '`': 'Backquote',
    '-': 'Minus',
    '=': 'Equal',
    Space: 'Space',
    Enter: 'Enter',
    Esc: 'Escape',
    Backspace: 'Backspace',
    Tab: 'Tab',
    '↑': 'ArrowUp',
    '↓': 'ArrowDown',
    '←': 'ArrowLeft',
    '→': 'ArrowRight',
    'Next Track': 'MediaTrackNext',
    'Fast Forward': 'MediaFastForward',
    'Red Button': 'ColorF0Red',
    'Green Button': 'ColorF1Green',
    'Yellow Button': 'ColorF2Yellow',
    'Blue Button': 'ColorF3Blue',
    OK: 'Select',
  };
  return reverseMap[formatted] ?? formatted;
}

