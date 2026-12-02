/** How long an unused, never-recalled memory takes to fall to half strength. */
export const BASE_HALF_LIFE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * How strongly a memory is held, in 0..1.
 *
 * One formula, no branches: strength halves every half-life since the memory was last used, and the
 * half-life grows with each use. So unused memories fade, and memories that keep coming up fade
 * more slowly (the spacing effect). Nothing is ever removed; a faded memory only ranks lower.
 */
export function strength(input: { now: number; lastUsedAt: number; uses: number }): number {
  const elapsed = Math.max(0, input.now - input.lastUsedAt);
  const halfLife = BASE_HALF_LIFE_MS * (1 + input.uses);
  return 2 ** (-elapsed / halfLife);
}
