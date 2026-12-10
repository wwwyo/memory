// Dreaming, run by a client. The memory defines the procedure and keeps the facts; the client decides when to
// dream (only it knows where the memory is used) and its own model does the judging. With the CLI (`memory dream`) the client:
//
//   1. reads dreamStatus: when the memory last dreamed, how many sessions have started since, which past days
//      of raw log are waiting, and whether another dream is running;
//   2. calls beginDream: it holds the dream and gets a token, the oldest waiting day and that day's material;
//   3. judges the day and calls applyDream with the token and its plan, or abortDream to give up;
//   4. goes back to 2 while days are waiting.
//
// Documents the owner brings in from elsewhere (a file or a folder, named by the client each time) are dreamed the
// same way, one document per dream, and the memory keeps only the facts, not the documents. night.json keeps a hash
// of each document as it was dreamed, so a document waits again only when its text changes.
//
// Today's log is still growing, so it waits for a later dream. night.json in the memory folder remembers the
// last day done and when, written in the same lock and commit as that day's facts, so no day is dreamed twice
// or skipped. Two dreams at once would judge the same day twice, so a dream holds .night, a file with its token,
// from begin to apply or abort. A client that dies leaves it behind; after an hour it no longer counts.

import { randomUUID } from 'node:crypto';
import { existsSync, linkSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dayOf } from '../memory/fact.ts';
import { type Memory, MemoryError } from '../memory/memory.ts';
import { type ImportSource, type SourceDocument, sourceDocuments } from './documents.ts';
import { applyNight, type NightPlan, type NightResult } from './night.ts';
import { checkImportPlan, checkSources, IMPORT_INSTRUCTIONS, INSTRUCTIONS, importMaterial, material } from './plan.ts';

export const STATE_FILE = 'night.json';
export const LOCK_FILE = '.night';
/** A dream that has held the lock this long has died. */
const LOCK_STALE_MS = 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** What a client needs to decide whether to dream now. */
export interface DreamStatus {
  /** When the memory last dreamed (ISO time), or null before the first dream. */
  last_dream: string | null;
  /** The last day of raw log turned into facts, or null. */
  dreamed_through: string | null;
  /** Where the count starts: the last dream, or before any dream the first thing the memory recorded. */
  since: string | null;
  /** Sessions started since then. */
  sessions_since: number;
  /** Past days of raw log not dreamed yet, oldest first. */
  days_waiting: string[];
  /** Documents of the source asked about that are new or changed since they were dreamed. */
  documents_waiting?: string[];
  /** Whether another dream holds the memory now. */
  running: boolean;
}

/** One dream is for a day of raw log or for one imported document. */
type Dreamed = { day: string; import?: undefined } | { day?: undefined; import: string };

export type DreamStart = Dreamed & {
  token: string;
  instructions: string;
  material: string;
};

export type DayDone = Dreamed &
  NightResult & {
    /** Days still waiting after this one. */
    days_waiting: string[];
  };

interface State {
  through?: string;
  at?: string;
  imported?: Record<string, string>;
}

type Lock = Dreamed & { token: string; hash?: string };

export function dreamStatus(memory: Memory, source?: ImportSource): DreamStatus {
  const state = readState(memory);
  const since = state.at ?? firstEvent(memory);
  return {
    last_dream: state.at ?? null,
    dreamed_through: state.through ?? null,
    since: since ?? null,
    sessions_since: since === undefined ? 0 : sessionsSince(memory, since, state.at === undefined),
    days_waiting: daysToDream(memory),
    ...(source === undefined ? {} : { documents_waiting: documentsToDream(memory, source).map((doc) => doc.name) }),
    running: heldLock(memory) !== undefined,
  };
}

/** Hold the dream and hand out the oldest waiting day, or with a source its first waiting document. */
export function beginDream(memory: Memory, source?: ImportSource): DreamStart {
  const document = source === undefined ? undefined : documentToDream(memory, source);
  const lock: Lock =
    document === undefined ? dayLock(memory) : { token: randomUUID(), import: document.name, hash: document.hash };
  takeLock(memory, lock);
  try {
    return lock.day !== undefined
      ? { token: lock.token, day: lock.day, instructions: INSTRUCTIONS, material: material(memory, lock.day) }
      : {
          token: lock.token,
          import: lock.import,
          instructions: IMPORT_INSTRUCTIONS,
          material: importMaterial(memory, lock.import, document?.text ?? ''),
        };
  } catch (error) {
    // No token reached the client, so nobody could end this dream: let it go now.
    releaseLock(memory, lock.token);
    throw error;
  }
}

function dayLock(memory: Memory): Lock {
  const day = daysToDream(memory)[0];
  if (day === undefined) throw new MemoryError('nothing to dream: no past day of raw log is waiting');
  return { token: randomUUID(), day };
}

function documentToDream(memory: Memory, source: ImportSource): SourceDocument {
  const document = documentsToDream(memory, source)[0];
  if (document === undefined) throw new MemoryError(`nothing to dream: every document in ${source.from} is dreamed`);
  return document;
}

/** The source's documents that are new or whose text changed since they were dreamed. */
export function documentsToDream(memory: Memory, source: ImportSource): SourceDocument[] {
  const { imported } = readState(memory);
  return sourceDocuments(source).filter((doc) => imported?.[doc.name] !== doc.hash);
}

/**
 * Check the plan against the held day or document and apply it. A plan that fails changes nothing and keeps the
 * dream held, so the client can fix it and try again, or abort.
 */
export function applyDream(memory: Memory, token: string, plan: NightPlan): DayDone {
  const lock = ownLock(memory, token);
  if (lock.import !== undefined) return applyImport(memory, lock, plan);
  if (!daysToDream(memory).includes(lock.day)) {
    releaseLock(memory, token);
    throw new MemoryError(`${lock.day} is already dreamed`);
  }
  checkSources(memory, lock.day, plan);
  // The day is marked done together with its facts, so a day is not dreamed twice.
  const state: State = { ...readState(memory), through: lock.day, at: memory.now().toISOString() };
  const result = applyNight(memory, plan, {
    day: lock.day,
    read: () => factsRead(memory, lock.day),
    files: { [STATE_FILE]: `${JSON.stringify(state, null, 2)}\n` },
  });
  releaseLock(memory, token);
  return { day: lock.day, ...result, days_waiting: daysToDream(memory) };
}

function applyImport(memory: Memory, lock: Lock & { import: string }, plan: NightPlan): DayDone {
  checkImportPlan(memory, lock.import, plan);
  const before = readState(memory);
  const state: State = {
    ...before,
    at: memory.now().toISOString(),
    imported: { ...before.imported, [lock.import]: lock.hash ?? '' },
  };
  const result = applyNight(memory, plan, {
    imported: lock.import,
    files: { [STATE_FILE]: `${JSON.stringify(state, null, 2)}\n` },
  });
  releaseLock(memory, lock.token);
  return { import: lock.import, ...result, days_waiting: daysToDream(memory) };
}

/** Give the dream up; its day or document stays waiting. */
export function abortDream(memory: Memory, token: string): void {
  ownLock(memory, token);
  releaseLock(memory, token);
}

/** Days with a raw log, after the last day done and before today, oldest first. */
export function daysToDream(memory: Memory): string[] {
  const { through } = readState(memory);
  const today = memory.today();
  return logDays(memory).filter((day) => day < today && (through === undefined || day > through));
}

function takeLock(memory: Memory, lock: Lock): void {
  const path = join(memory.dir, LOCK_FILE);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(path, `${JSON.stringify(lock)}\n`, { flag: 'wx', mode: 0o600 });
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (heldLock(memory) !== undefined) break;
      // A dead dream's lock: move it aside first, so two clients cannot both remove a lock and both take it.
      try {
        renameSync(path, `${path}.${randomUUID()}`);
      } catch {}
      for (const name of readdirSync(memory.dir)) {
        if (name.startsWith(`${LOCK_FILE}.`)) rmSync(join(memory.dir, name), { force: true });
      }
    }
  }
  throw new MemoryError('another dream is running; try again later');
}

/** The lock a live dream holds, if any. */
function heldLock(memory: Memory): Lock | undefined {
  const path = join(memory.dir, LOCK_FILE);
  try {
    if (Date.now() - statSync(path).mtimeMs >= LOCK_STALE_MS) return undefined;
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Partial<Record<keyof Lock, unknown>>;
    if (typeof raw.token !== 'string') return undefined;
    if (typeof raw.day === 'string') return { token: raw.token, day: raw.day };
    if (typeof raw.import === 'string' && typeof raw.hash === 'string') {
      return { token: raw.token, import: raw.import, hash: raw.hash };
    }
  } catch {}
  return undefined;
}

function ownLock(memory: Memory, token: string): Lock {
  const lock = heldLock(memory);
  if (lock === undefined || lock.token !== token) {
    throw new MemoryError('this dream is not running (it ended or was given up); start one with `memory dream begin`');
  }
  return lock;
}

/**
 * Let go of this dream's lock, and only of it: a dream that outlived the hour may find another dream holding the
 * lock by now. The lock is moved aside before it is checked, so it cannot change between the check and the
 * removal; another dream's lock is linked back, never over a lock taken meanwhile.
 */
function releaseLock(memory: Memory, token: string): void {
  const path = join(memory.dir, LOCK_FILE);
  const aside = join(memory.dir, `${LOCK_FILE}-release.${randomUUID()}`);
  try {
    renameSync(path, aside);
  } catch {
    return; // already gone
  }
  try {
    if ((JSON.parse(readFileSync(aside, 'utf8')) as { token?: unknown }).token !== token) linkSync(aside, path);
  } catch {
  } finally {
    rmSync(aside, { force: true });
  }
}

function readState(memory: Memory): State {
  const path = join(memory.dir, STATE_FILE);
  if (!existsSync(path)) return {};
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  const imported =
    typeof raw.imported === 'object' && raw.imported !== null
      ? Object.fromEntries(
          Object.entries(raw.imported).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
        )
      : undefined;
  return {
    through: typeof raw.through === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.through) ? raw.through : undefined,
    at: typeof raw.at === 'string' && !Number.isNaN(Date.parse(raw.at)) ? raw.at : undefined,
    imported,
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

/** Facts an AI read on that day (with read; a search alone does not count). */
export function factsRead(memory: Memory, day: string): string[] {
  const names = events(memory, day).flatMap((event) => {
    const e = event as { kind?: unknown; tool?: unknown; files?: unknown };
    if (e.kind !== 'tool' || e.tool !== 'read' || !Array.isArray(e.files)) return [];
    return e.files.flatMap((file) => {
      const path = typeof file === 'string' ? file.replace(/^\.\//, '') : '';
      return path.startsWith('facts/') ? [path.slice('facts/'.length)] : [];
    });
  });
  return [...new Set(names)];
}

function firstEvent(memory: Memory): string | undefined {
  const first = logDays(memory)[0];
  const at = first === undefined ? undefined : events(memory, first)[0]?.at;
  return typeof at === 'string' ? at : undefined;
}

/** Sessions after `since` (or at it, when it is the memory's first event). */
function sessionsSince(memory: Memory, since: string, inclusive: boolean): number {
  const start = Date.parse(since);
  // A log file holds one local day; the day before is read too, in case `since` falls near midnight.
  const from = dayOf(new Date(start - 24 * HOUR_MS));
  return logDays(memory)
    .filter((day) => day >= from)
    .flatMap((day) => events(memory, day))
    .filter((event) => {
      if (event.kind !== 'session' || typeof event.at !== 'string') return false;
      const at = Date.parse(event.at);
      return inclusive ? at >= start : at > start;
    }).length;
}
