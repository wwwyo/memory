import { expect, test } from 'vitest';
import { relevance } from '../../src/hosted/memory/relevance.ts';

test('matches Japanese without word boundaries', () => {
  expect(relevance('猫の手術', '来週の火曜に猫の手術がある')).toBe(1);
});

test('matches English regardless of case and spacing', () => {
  expect(relevance('Aisle Seat', 'I prefer an aisle seat on flights')).toBe(1);
});

test('does not translate: a Japanese query does not find English text', () => {
  expect(relevance('通路側', 'I prefer an aisle seat')).toBe(0);
});

test('an empty query matches nothing', () => {
  expect(relevance('   ', 'anything')).toBe(0);
});

test('a one-character query still matches (common in Japanese)', () => {
  expect(relevance('猫', '猫の名前はモチ')).toBe(1);
  expect(relevance('犬', '猫の名前はモチ')).toBe(0);
});
