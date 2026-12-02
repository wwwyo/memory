import { expect, test } from 'vitest';
import { BASE_HALF_LIFE_MS, strength } from '../../src/hosted/memory/strength.ts';

test('a memory used just now is held at full strength', () => {
  expect(strength({ now: 1000, lastUsedAt: 1000, uses: 0 })).toBe(1);
});

test('an unused memory halves every base half-life', () => {
  expect(strength({ now: BASE_HALF_LIFE_MS, lastUsedAt: 0, uses: 0 })).toBeCloseTo(0.5);
  expect(strength({ now: 2 * BASE_HALF_LIFE_MS, lastUsedAt: 0, uses: 0 })).toBeCloseTo(0.25);
});

test('a memory that keeps coming up fades more slowly', () => {
  const later = { now: 30 * BASE_HALF_LIFE_MS, lastUsedAt: 0 };
  expect(strength({ ...later, uses: 10 })).toBeGreaterThan(strength({ ...later, uses: 1 }));
});

test('it never reaches zero: nothing is removed, it only ranks lower', () => {
  expect(strength({ now: 100 * BASE_HALF_LIFE_MS, lastUsedAt: 0, uses: 0 })).toBeGreaterThan(0);
});
