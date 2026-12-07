import { describe, expect, it } from 'vitest';
import {
  countWords,
  deduplicateCurtainLines,
  parseAiLineBatch,
  validateCurtainLine,
} from '../../src/shared/curtainValidator';

describe('curtainValidator', () => {
  it('counts words cleanly', () => {
    expect(countWords('   ')).toBe(0);
    expect(countWords('Honey never spoils inside sealed jars.')).toBe(6);
  });

  it('strips numbering, bullets, markdown, and outer quotes', () => {
    expect(validateCurtainLine('1. **"Octopuses have three beating hearts and blue blood."**')).toBe(
      'Octopuses have three beating hearts and blue blood.',
    );
    expect(validateCurtainLine('- Fun fact: Lightning heats surrounding air hotter than sunlight.')).toBe(
      'Lightning heats surrounding air hotter than sunlight.',
    );
  });

  it('rejects lines shorter than 5 words or longer than 15 words', () => {
    expect(validateCurtainLine('Too short here.')).toBeNull();
    expect(
      validateCurtainLine(
        'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen.',
      ),
    ).toBeNull();
    expect(
      validateCurtainLine('Honey never spoils inside clean dry sealed glass jars at all.'),
    ).toBe('Honey never spoils inside clean dry sealed glass jars at all.');
  });

  it('rejects truncated lines, URLs, conversational filler, or unsafe terms', () => {
    expect(validateCurtainLine('This sentence looks completely finished...')).toBeNull();
    expect(validateCurtainLine('Visit https://example.com for more interesting trivia.')).toBeNull();
    expect(validateCurtainLine('Sure, here are ten cool science facts for you.')).toBeNull();
    expect(validateCurtainLine('I cannot answer that request right now.')).toBeNull();
    expect(validateCurtainLine('This line ends without terminal punctuation')).toBeNull();
  });

  it('deduplicates repeated lines case-insensitively', () => {
    const unique = deduplicateCurtainLines([
      'Honey never spoils inside clean sealed glass jars.',
      '1. Honey never spoils inside clean sealed glass jars!',
      'Bananas carry trace natural radioactive potassium-40.',
    ]);
    expect(unique).toEqual([
      'Honey never spoils inside clean sealed glass jars.',
      'Bananas carry trace natural radioactive potassium-40.',
    ]);
  });

  it('parses multi-line AI batches up to requested limit', () => {
    const batch = parseAiLineBatch(
      [
        'Sure, here are your facts:',
        '1. Lightning heats air five times hotter than the Sun surface.',
        '2. *Bananas naturally contain tiny amounts of potassium.*',
        'Too tiny.',
        '3. Saturn is less dense than liquid water overall.',
      ].join('\n'),
      2,
    );
    expect(batch).toEqual([
      'Lightning heats air five times hotter than the Sun surface.',
      'Bananas naturally contain tiny amounts of potassium.',
    ]);
  });
});

