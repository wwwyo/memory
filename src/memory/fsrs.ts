// How strongly a fact is held, by FSRS (Free Spaced Repetition Scheduler), version 4.5 with its default weights.
//
// Every fact carries a stability S (days until recall drops to 90%) and a difficulty D (1..10).
// Retrievability R, the chance it can still be recalled, follows from S and the days since it was last used:
//   R = (1 + 19/81 × days ÷ S) ^ −0.5        so R = 90% when days = S.
// The nightly job grades each fact: used and not corrected is Good, corrected is Again (the fact is
// overwritten), a fact the owner asked to keep starts at Easy. Facts that are not used are never graded:
// their R falls with time and they sink in the ranking, but nothing is deleted.

export type Grade = 1 | 2 | 3 | 4;
export const AGAIN: Grade = 1;
export const HARD: Grade = 2;
export const GOOD: Grade = 3;
export const EASY: Grade = 4;

export interface Strength {
  /** Stability in days. */
  s: number;
  /** Difficulty, 1 (easy) to 10 (hard). */
  d: number;
}

/** FSRS-4.5 default weights w0..w16. */
const W = [
  0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975, 0.031, 1.6474, 0.1367, 1.0461, 2.1072, 0.0793, 0.3246, 1.587,
  0.2272, 2.8755,
] as const;
const FACTOR = 19 / 81;
const DECAY = -0.5;
const MIN_S = 0.01;

const w = (i: number): number => W[i] as number;
const clampD = (d: number): number => Math.min(10, Math.max(1, d));
const initialD = (grade: Grade): number => w(4) - (grade - 3) * w(5);

/** The chance a fact with stability s can still be recalled after this many days. */
export function retrievability(days: number, s: number): number {
  return (1 + (FACTOR * Math.max(0, days)) / s) ** DECAY;
}

/** The strength of a new fact. New facts start at Good; one the owner asked to keep starts at Easy. */
export function initial(grade: Grade): Strength {
  return { s: w(grade - 1), d: clampD(initialD(grade)) };
}

/** The strength after a grade, given the days since the fact was last used. */
export function review(prev: Strength, days: number, grade: Grade): Strength {
  const r = retrievability(days, prev.s);
  const d = clampD(w(7) * initialD(GOOD) + (1 - w(7)) * (prev.d - w(6) * (grade - 3)));
  let s: number;
  if (grade === AGAIN) {
    const forgot = w(11) * prev.d ** -w(12) * ((prev.s + 1) ** w(13) - 1) * Math.exp(w(14) * (1 - r));
    // A correction never makes a fact more stable than it was.
    s = Math.min(forgot, prev.s);
  } else {
    const hard = grade === HARD ? w(15) : 1;
    const easy = grade === EASY ? w(16) : 1;
    s = prev.s * (Math.exp(w(8)) * (11 - prev.d) * prev.s ** -w(9) * (Math.exp(w(10) * (1 - r)) - 1) * hard * easy + 1);
  }
  return { s: Math.max(MIN_S, s), d };
}
