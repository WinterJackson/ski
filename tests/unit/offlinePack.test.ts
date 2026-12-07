import { describe, expect, it } from 'vitest';
import { OFFLINE_FACTS } from '../../src/background/offlineFacts';
import { OFFLINE_FACTS_MORE } from '../../src/background/offlineFactsMore';
import {
  getAllOfflineFacts,
  getOfflineCurtainBatch,
} from '../../src/background/offlinePack';
import { countWords, normalizeCurtainKey, validateCurtainLine } from '../../src/shared/curtainValidator';

describe('offlinePack integrity', () => {
  it('contains exactly 1,000 unique valid facts across both seed banks', () => {
    const combinedSeeds = [...OFFLINE_FACTS, ...OFFLINE_FACTS_MORE];
    const invalidFacts = combinedSeeds.filter((entry) => validateCurtainLine(entry.text) === null);

    expect(invalidFacts).toEqual([]);
    expect(OFFLINE_FACTS).toHaveLength(500);
    expect(OFFLINE_FACTS_MORE).toHaveLength(500);

    const facts = getAllOfflineFacts();
    expect(facts).toHaveLength(1000);
    expect(facts.every((entry) => entry.kind === 'fact')).toBe(true);

    const uniqueKeys = new Set(facts.map((entry) => normalizeCurtainKey(entry.text)));
    expect(uniqueKeys.size).toBe(1000);
  });

  it('enforces 5 to 15 words on every offline fact', () => {
    for (const entry of getAllOfflineFacts()) {
      const words = countWords(entry.text);
      expect(words).toBeGreaterThanOrEqual(5);
      expect(words).toBeLessThanOrEqual(15);
    }
  });

  it('filters by preferred topics while keeping non-empty facts fallback', () => {
    const batch = getOfflineCurtainBatch({
      topicMode: 'selected',
      presetTopics: ['space', 'science'],
      limit: 25,
    });
    expect(batch).toHaveLength(25);
    expect(batch.every((entry) => entry.kind === 'fact')).toBe(true);
    expect(batch.every((entry) => entry.topic === 'space' || entry.topic === 'science')).toBe(true);
  });
});
