// One run of the nightly job (`seahorse night`): dream every day of raw log not dreamed yet, oldest first,
// up to yesterday. Today's log is still growing, so it waits for a later run.
//
// When it runs: not at a fixed time but once it is due (dreamDue). It is due when at least 24 hours have
// passed since the last dream, the memory was used in at least 5 sessions since then, and no other dream is
// running. seahorse checks this each time a client starts a session, and starts the night in the background.
//
// night.json in the memory folder remembers the last day done and when. A day that fails stops the run there
// and is tried again next time, so no day is skipped. Two runs at once would judge the same day twice, so a
// run holds .night while it works.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { dayOf } from '../memory/fact.ts';
import type { Memory } from '../memory/memory.ts';
import { applyNight, type Dreamer, type NightResult } from './night.ts';

export const STATE_FILE = 'night.json';
const LOCK = '.night';
/** A run that has held the lock this long has died. */
const NIGHT_STALE_MS = 6 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export interface DayDone extends NightResult {
  day: string;
}

/** When the night is due: hours since the last dream, and sessions since then. */
export interface DueRule {
  hours: number;
  sessions: number;
}

interface State {
  /** The last day of raw log turned into facts. */
  through?: string;
  /** When that run happened (ISO time). */
  at?: string;
}

/** Days with a raw log, after the last day done and before today, oldest first. */
export function daysToDream(memory: Memory): string[] {
  const { through } = readState(memory);
  const today = memory.today();
  return logDays(memory).filter((day) => day < today && (through === undefined || day > through));
}

/**
 * Whether the night should run now: a day is waiting, rule.hours have passed since the last dream (or since
 * the first thing the memory recorded, before any dream), rule.sessions sessions have started since then, and
 * no other dream is running.
 */
export function dreamDue(memory: Memory, rule: DueRule): boolean {
  if (running(memory)) return false;
  if (daysToDream(memory).length === 0) return false;
  const since = readState(memory).at ?? firstEvent(memory);
  if (since === undefined) return false;
  const now = memory.now().getTime();
  if (now - Date.parse(since) < rule.hours * HOUR_MS) return false;
  return sessionsSince(memory, since) >= rule.sessions;
}

export async function runNights(
  memory: Memory,
  dreamer: Dreamer,
  onDay: (done: DayDone) => void = () => {},
): Promise<DayDone[]> {
  const lock = join(memory.dir, LOCK);
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    if (running(memory)) throw new Error('another dream is already running');
  }
  try {
    const done: DayDone[] = [];
    for (const day of daysToDream(memory)) {
      // The model may take minutes; the memory is locked only while the plan is written.
      const plan = await dreamer.plan({ day, memory });
      // The day is marked done together with its facts, so a day is not dreamed twice.
      const state: State = { through: day, at: memory.now().toISOString() };
      const result = { day, ...applyNight(memory, plan, day, { [STATE_FILE]: `${JSON.stringify(state, null, 2)}\n` }) };
      done.push(result);
      onDay(result);
    }
    return done;
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

function running(memory: Memory): boolean {
  try {
    return Date.now() - statSync(join(memory.dir, LOCK)).mtimeMs < NIGHT_STALE_MS;
  } catch {
    return false;
  }
}

function readState(memory: Memory): State {
  const path = join(memory.dir, STATE_FILE);
  if (!existsSync(path)) return {};
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  return {
    through: typeof raw.through === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.through) ? raw.through : undefined,
    at: typeof raw.at === 'string' && !Number.isNaN(Date.parse(raw.at)) ? raw.at : undefined,
  };
}

function logDays(memory: Memory): string[] {
  return readdirSync(join(memory.dir, 'log'))
    .map((name) => /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name)?.[1])
    .filter((day): day is string => day !== undefined)
    .sort();
}

function events(memory: Memory, day: string): { at?: unknown; kind?: unknown }[] {
  return readFileSync(join(memory.dir, 'log', `${day}.jsonl`), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as { at?: unknown; kind?: unknown }];
      } catch {
        return [];
      }
    });
}

function firstEvent(memory: Memory): string | undefined {
  const first = logDays(memory)[0];
  const at = first === undefined ? undefined : events(memory, first)[0]?.at;
  return typeof at === 'string' ? at : undefined;
}

function sessionsSince(memory: Memory, since: string): number {
  const start = Date.parse(since);
  // A log file holds one local day; the day before is read too, in case `since` falls near midnight.
  const from = dayOf(new Date(start - 24 * HOUR_MS));
  return logDays(memory)
    .filter((day) => day >= from)
    .flatMap((day) => events(memory, day))
    .filter((event) => event.kind === 'session' && typeof event.at === 'string' && Date.parse(event.at) > start).length;
}
