import {
  type CurtainEntry,
  normalizeCurtainKey,
  validateCurtainLine,
} from '../shared/curtainValidator';
import { OFFLINE_FACTS } from './offlineFacts';
import { OFFLINE_FACTS_MORE } from './offlineFactsMore';

function buildFactEntries(): CurtainEntry[] {
  const seen = new Set<string>();
  const list: CurtainEntry[] = [];

  for (const seed of [...OFFLINE_FACTS, ...OFFLINE_FACTS_MORE]) {
    const cleaned = validateCurtainLine(seed.text);
    if (!cleaned) {
      continue;
    }
    const key = normalizeCurtainKey(cleaned);
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    list.push({
      text: cleaned,
      kind: 'fact',
      topic: seed.topic,
      source: 'offline',
    });
  }

  return list;
}

let cachedFacts: CurtainEntry[] | null = null;

export function getAllOfflineFacts(): readonly CurtainEntry[] {
  if (!cachedFacts) {
    cachedFacts = buildFactEntries();
  }
  return cachedFacts;
}

function shuffleInPlace<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = items[i]!;
    items[i] = items[j]!;
    items[j] = tmp;
  }
  return items;
}

export interface OfflineBatchQuery {
  topicMode?: 'random' | 'selected';
  presetTopics?: readonly string[];
  limit?: number;
}

/**
 * Returns a shuffled slice of verified offline facts matching the requested topics.
 * Falls back cleanly to all 1,000 facts if the chosen filter yields zero rows.
 */
export function getOfflineCurtainBatch(query: OfflineBatchQuery): CurtainEntry[] {
  let pool = [...getAllOfflineFacts()];

  const wantedTopics =
    query.topicMode === 'selected' && query.presetTopics && query.presetTopics.length > 0
      ? new Set(query.presetTopics.map((topic) => topic.toLowerCase()))
      : null;

  if (wantedTopics) {
    const filtered = pool.filter((entry) => entry.topic && wantedTopics.has(entry.topic));
    if (filtered.length > 0) {
      pool = filtered;
    }
  }

  shuffleInPlace(pool);
  const limit = Math.max(1, Math.min(query.limit ?? 60, pool.length));
  return pool.slice(0, limit);
}
