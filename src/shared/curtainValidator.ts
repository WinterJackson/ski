export type CurtainKind = 'fact';

export type CurtainSource = 'offline' | 'ai' | 'video-ai';

export interface CurtainEntry {
  text: string;
  kind: CurtainKind;
  topic?: string;
  source: CurtainSource;
}

export const PRESET_CURTAIN_TOPICS = [
  { id: 'science', label: 'Science' },
  { id: 'space', label: 'Space' },
  { id: 'tech', label: 'Tech' },
  { id: 'history', label: 'History' },
  { id: 'animals', label: 'Animals' },
  { id: 'music', label: 'Music' },
  { id: 'geography', label: 'Geography' },
  { id: 'wordplay', label: 'Wordplay' },
] as const;

export type CurtainPresetTopic = (typeof PRESET_CURTAIN_TOPICS)[number]['id'];

export const MIN_CURTAIN_WORDS = 5;
export const MAX_CURTAIN_WORDS = 15;
export const MAX_CURTAIN_CHARS = 120;

const REFUSAL_OR_META_PREFIX_RE =
  /^(?:sure[,!.: ]|here (?:are|is) |certainly[,!.: ]|of course[,!.: ]|i cannot|i can't|i am sorry|sorry[,!.: ]|as an ai|note[: ]|disclaimer[: ]|let me know)/i;

const LABEL_PREFIX_RE = /^(?:fact|fun fact|trivia|tip)\s*[:\-–]\s*/i;

const URL_OR_MARKUP_RE = /(?:https?:\/\/|www\.|<[^>]+>|[{}<>])/i;

const UNSAFE_WORDS_RE =
  /\b(?:fuck\w*|shit\w*|bitch\w*|asshole\w*|cunt\w*|dick\w*|cock\w*|pussy\w*|whore\w*|slut\w*|nigger\w*|faggot\w*|retard\w*|kill yourself|suicide)\b/i;

/**
 * Counts whitespace-delimited words in a trimmed line.
 */
export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  return trimmed.split(/\s+/).length;
}

function stripDecorations(raw: string): string {
  let line = raw.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
  // Strip leading list markers like "1.", "1)", "-", "*", "•"
  line = line.replace(/^(?:\d+[.)]\s*|[-*•–—]\s+)/, '').trim();
  // Strip markdown bold/italic/code wrappers repeatedly
  line = line.replace(/[*_`]+/g, '').trim();
  // Strip common outer quotes
  if (
    (line.startsWith('"') && line.endsWith('"')) ||
    (line.startsWith("'") && line.endsWith("'")) ||
    (line.startsWith('“') && line.endsWith('”')) ||
    (line.startsWith('‘') && line.endsWith('’'))
  ) {
    line = line.slice(1, -1).trim();
  }
  // Strip leading "Fact:" or "Joke:" label if the model echoed one
  line = line.replace(LABEL_PREFIX_RE, '').trim();
  return line;
}

/**
 * Normalizes a candidate line to lowercase alphanumeric words for deduplication.
 */
export function normalizeCurtainKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ValidateLineOptions {
  minWords?: number;
  maxWords?: number;
  maxChars?: number;
}

/**
 * Cleans and strictly validates a single short fact line.
 * Rejects truncated lines, URLs/markup, conversational filler, unsafe words,
 * and lines outside the [minWords, maxWords] complete-sentence range.
 */
export function validateCurtainLine(raw: string, options: ValidateLineOptions = {}): string | null {
  if (typeof raw !== 'string') {
    return null;
  }

  const minWords = options.minWords ?? MIN_CURTAIN_WORDS;
  const maxWords = options.maxWords ?? MAX_CURTAIN_WORDS;
  const maxChars = options.maxChars ?? MAX_CURTAIN_CHARS;

  const cleaned = stripDecorations(raw);
  if (!cleaned) {
    return null;
  }

  if (REFUSAL_OR_META_PREFIX_RE.test(cleaned)) {
    return null;
  }
  if (URL_OR_MARKUP_RE.test(cleaned) || UNSAFE_WORDS_RE.test(cleaned)) {
    return null;
  }
  if (cleaned.includes('...') || cleaned.includes('…')) {
    return null;
  }
  if (!/[.!?]$/.test(cleaned)) {
    return null;
  }
  if (cleaned.length > maxChars) {
    return null;
  }

  const words = countWords(cleaned);
  if (words < minWords || words > maxWords) {
    return null;
  }

  // Reject unclosed double quotes inside the line
  const quoteCount = (cleaned.match(/"/g) ?? []).length;
  if (quoteCount % 2 !== 0) {
    return null;
  }

  return cleaned;
}

/**
 * Validates and deduplicates candidate lines while preserving order.
 */
export function deduplicateCurtainLines(
  candidates: readonly string[],
  options: ValidateLineOptions = {},
): string[] {
  const seen = new Set<string>();
  const valid: string[] = [];

  for (const candidate of candidates) {
    const cleaned = validateCurtainLine(candidate, options);
    if (!cleaned) {
      continue;
    }
    const key = normalizeCurtainKey(cleaned);
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    valid.push(cleaned);
  }

  return valid;
}

/**
 * Filters raw newline/bullet AI output into validated, unique short lines.
 */
export function parseAiLineBatch(rawText: string, limit = 25): string[] {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return [];
  }
  const rawLines = rawText
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  return deduplicateCurtainLines(rawLines).slice(0, Math.max(1, limit));
}

