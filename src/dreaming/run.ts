// One run of the nightly job (`seahorse night`): dream every day of raw log not dreamed yet, oldest first,
// up to yesterday. Today's log is still growing, so it waits for tomorrow night.
//
// night.json in the memory folder remembers the last day done. A day that fails stops the run there and is
// tried again next time, so no day is skipped. Two runs at once (the scheduler and a hand-started one) would
// judge the same day twice, so a run holds .night while it works.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Memory } from '../memory/memory.ts';
import { applyNight, type Dreamer, type NightResult } from './night.ts';

export const STATE_FILE = 'night.json';
/** A run that has held the lock this long has died. */
const NIGHT_STALE_MS = 6 * 60 * 60 * 1000;

export interface DayDone extends NightResult {
  day: string;
}

/** Days with a raw log, after the last day done and before today, oldest first. */
export function daysToDream(memory: Memory): string[] {
  const through = lastDreamed(memory);
  const today = memory.today();
  return readdirSync(join(memory.dir, 'log'))
    .map((name) => /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name)?.[1])
    .filter((day): day is string => day !== undefined && day < today && (through === undefined || day > through))
    .sort();
}

export async function runNights(
  memory: Memory,
  dreamer: Dreamer,
  onDay: (done: DayDone) => void = () => {},
): Promise<DayDone[]> {
  const lock = join(memory.dir, '.night');
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    if (Date.now() - statSync(lock).mtimeMs < NIGHT_STALE_MS) throw new Error('another night is already running');
  }
  try {
    const done: DayDone[] = [];
    for (const day of daysToDream(memory)) {
      // The model may take minutes; the memory is locked only while the plan is written.
      const plan = await dreamer.plan({ day, memory });
      const result = { day, ...applyNight(memory, plan, day) };
      memory.locked(() => memory.write(STATE_FILE, `${JSON.stringify({ through: day }, null, 2)}\n`));
      memory.commit(`seahorse: dreamed through ${day}`, [STATE_FILE]);
      done.push(result);
      onDay(result);
    }
    return done;
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

function lastDreamed(memory: Memory): string | undefined {
  const path = join(memory.dir, STATE_FILE);
  if (!existsSync(path)) return undefined;
  const through = (JSON.parse(readFileSync(path, 'utf8')) as { through?: unknown }).through;
  return typeof through === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(through) ? through : undefined;
}
