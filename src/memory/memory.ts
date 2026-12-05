// The memory is a folder of plain files, kept in Git:
//
//   MEMORY.md   what an AI should always know about the owner, the most important points and a table of contents;
//               the one note always in context: a resource to load at the start, editable, at most 8,000 characters
//   facts/      one fact per Markdown file, flat, each of one of three kinds (fact.ts)   written only by dreaming
//   log/        the raw log, one JSON line per event per day   append-only, never changed
//   import/     documents the owner brought in from elsewhere (`memory import`), one file each, as they were given
//
// The rules the memory keeps:
// 1. Keep everything. The raw log is append-only and nothing is ever deleted.
// 2. Forgetting is overwriting. A corrected fact is rewritten in place; Git keeps what it said before.
// 3. Strength comes from FSRS (fsrs.ts). Unused facts are kept and only sink in the ranking.
// 4. Every fact points back to the raw log lines it came from, or to the imported document (import:<origin>/<id>).
//    A fact from an imported document has no date, and what the owner says in conversation outweighs it.
// 5. Facts stay in the language they were said in. Nothing is translated.
// 6. Every fact is of one kind: semantic, episodic or procedural. No other kind is written, and there are no tags.
// 7. A semantic fact holds only what is particular to the owner and the people, projects, decisions and likes
//    around them, never general knowledge a model already has.
//
// Who an assistant is and how it behaves belong to the client, not to the memory. How to use the memory is the
// MCP server's instructions.

import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, sep } from 'node:path';
import { dayOf, FACT_NAME, type Fact, factR, formatFact, parseFact, upgradeFact } from './fact.ts';
import { globsAllow, parseRgArgs, type RgResult, rg } from './rg.ts';

/** The note at the top of the folder, always in context: offered as an MCP resource and editable. */
export const NOTES = ['MEMORY.md'] as const;
export const EDITABLE = NOTES;
export type Editable = (typeof EDITABLE)[number];
/** How long MEMORY.md may be. It is in context in every conversation, so the memory keeps it short. */
export const MEMORY_MAX_CHARS = 8_000;
/** A note's length as its limit counts it: characters, not counting the final line break. */
export const noteLength = (text: string): number => [...text.replace(/\r?\n$/, '')].length;
const READ_LIMIT = 2_000;
/** A raw log file's path inside the folder. */
export const LOG_FILE = /^log\/\d{4}-\d{2}-\d{2}\.jsonl$/;
/** An imported document's name, <origin>/<id>: two or more plain segments, so it is also its path under import/. */
export const IMPORT_NAME = /^[\p{L}\p{N}][\p{L}\p{N}._-]*(?:\/[\p{L}\p{N}][\p{L}\p{N}._-]*)+$/u;
export const IMPORT_SOURCE = 'import:';
const IMPORT_DIR = 'import';
/** How long to wait for another process's write, and when a left-over lock counts as stale. */
const LOCK_WAIT_MS = 10_000;
const LOCK_STALE_MS = 30_000;

const STARTERS: Record<(typeof NOTES)[number], string> = {
  'MEMORY.md':
    '# MEMORY\n\nWhat an AI should always know about the owner, the most important points, and what is in this memory.\n',
};
/** Earlier versions kept a second note, USER.md, with what an AI should always know about the owner. */
const OLD_USER = 'USER.md';
const OLD_USER_STARTER = '# USER\n\nWhat an AI should always know about the owner. Rewritten when the memory dreams.\n';

export class MemoryError extends Error {}

/** A dream's plan the memory will not apply; nothing was written, and a fixed plan can be applied again. */
export class PlanRefused extends MemoryError {}

/** One event in the raw log. */
export type LogEntry =
  | { kind: 'message'; speaker: string; text: string; client?: string; conversation?: string }
  | { kind: 'tool'; tool: string; args: unknown; files?: string[] }
  /** A client started a session (an MCP connection). `memory dream status` counts these, so a client can tell how much the memory was used. */
  | { kind: 'session'; client?: string };

export interface MemoryOptions {
  /** The clock, for tests. */
  now?: () => Date;
  /** Keep history in Git (default true; off when git is not installed). */
  git?: boolean;
}

export class Memory {
  readonly dir: string;
  readonly now: () => Date;
  private git: boolean;
  /** Git was wanted but its history could not be started, so old facts are not rewritten without a record. */
  private historyFailed = false;

  constructor(dir: string, options: MemoryOptions = {}) {
    this.dir = dir;
    this.now = options.now ?? (() => new Date());
    mkdirSync(join(dir, 'facts'), { recursive: true, mode: 0o700 });
    mkdirSync(join(dir, 'log'), { recursive: true, mode: 0o700 });
    for (const name of NOTES) {
      const path = join(dir, name);
      try {
        // wx: two processes starting at once must not overwrite each other.
        writeFileSync(path, STARTERS[name], { flag: 'wx', mode: 0o600 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
    this.git = (options.git ?? true) && hasGit();
    if (this.git && !existsSync(join(dir, '.git'))) {
      // Several clients may start their own process on a new folder at once: only one makes the history.
      this.locked(() => {
        if (existsSync(join(dir, '.git'))) return;
        try {
          runGit(dir, ['init', '-q']);
        } catch (error) {
          console.error(`memory: could not start the memory's Git history: ${(error as Error).message}`);
          // Without its own .git, Git would commit into a repository above the folder.
          this.git = false;
          this.historyFailed = true;
          return;
        }
        this.commit('memory: start the memory');
      });
    }
    if (existsSync(join(dir, OLD_USER))) this.locked(() => this.moveOldUser());
    if (this.oldFacts().length > 0) this.locked(() => this.upgradeOldFacts());
  }

  /** Facts written before kinds: with `about` tags, or with no valid `kind`. */
  private oldFacts(): [relative: string, upgraded: string][] {
    return readdirSync(join(this.dir, 'facts'))
      .filter((name) => FACT_NAME.test(name))
      .map((name): [string, string | undefined] => [
        `facts/${name}`,
        upgradeFact(readFileSync(join(this.dir, 'facts', name), 'utf8')),
      ])
      .filter((entry): entry is [string, string] => entry[1] !== undefined);
  }

  /**
   * A folder from an earlier version has facts with `about` tags and no `kind`. Their tags are dropped (a name the
   * text does not mention is added to the text, where rg finds it) and they become semantic, the kind of a lasting
   * fact; every other line stays as it was. Git records them as they were first: if it cannot, they wait for the
   * next start. Safe to run again after a stop half way.
   */
  private upgradeOldFacts(): void {
    const old = this.oldFacts();
    if (old.length === 0) return; // another process upgraded them first
    if (this.historyFailed) return;
    if (!this.commit('memory: keep facts before giving them a kind', ['facts'])) return;
    this.writeAll(old);
    this.commit('memory: give every fact a kind and drop about tags', ['facts']);
  }

  /**
   * A folder from an earlier version still has USER.md. Its words move into MEMORY.md, the one note now, under
   * their own heading. USER.md is first recorded in Git as it is, then removed, so the history keeps it. Nothing is
   * lost: a USER.md still as it started holds nothing of the owner's. Safe to run again after a stop half way: words
   * already moved are not added twice.
   */
  private moveOldUser(): void {
    const path = join(this.dir, OLD_USER);
    if (!existsSync(path)) return; // another process moved it first
    this.commit('memory: keep USER.md before moving it', [OLD_USER]);
    const user = readFileSync(path, 'utf8');
    if (user !== OLD_USER_STARTER && user.trim() !== '') {
      const section = `## About the owner (from USER.md)\n\n${user.replace(/^# USER[ \t]*\r?\n/, '').trim()}\n`;
      const before = readFileSync(join(this.dir, 'MEMORY.md'), 'utf8');
      if (!before.includes(section)) this.write('MEMORY.md', `${before.trimEnd()}\n\n${section}`);
    }
    rmSync(path);
    // Everything, not just the two paths: a USER.md that Git never had would make naming it fail.
    this.commit('memory: move USER.md into MEMORY.md');
  }

  today(): string {
    return dayOf(this.now());
  }

  /** Every fact, most retrievable first (ties by name, so the order is stable). */
  facts(): Fact[] {
    const today = this.today();
    return readdirSync(join(this.dir, 'facts'))
      .filter((name) => FACT_NAME.test(name))
      .map((name) => parseFact(name, readFileSync(join(this.dir, 'facts', name), 'utf8')))
      .map((fact) => ({ fact, r: factR(fact, today) }))
      .sort((a, b) => b.r - a.r || a.fact.name.localeCompare(b.fact.name))
      .map(({ fact }) => fact);
  }

  /** The raw log's days, newest first. */
  logDays(): string[] {
    return readdirSync(join(this.dir, 'log'))
      .filter((name) => LOG_FILE.test(`log/${name}`))
      .map((name) => name.slice(0, -'.jsonl'.length))
      .sort()
      .reverse();
  }

  /**
   * Search facts and the raw log with ripgrep's arguments: facts most retrievable first, then the raw log, newest
   * day first. In the raw log only what was said is searched (message lines); tool calls and sessions are not, so
   * a search never finds earlier searches. Throws RgUsageError on arguments it does not take.
   */
  rg(args: readonly string[]): RgResult {
    const options = parseRgArgs(args);
    const wanted = options.paths.map((p) => p.replace(/^\.\//, '').replace(/\/+$/, ''));
    for (const path of wanted) {
      const fact = /^facts\/[^/]+$/.test(path);
      if (!(path === 'facts' || path === 'log' || path === '.' || fact || LOG_FILE.test(path))) {
        throw new MemoryError(`rg searches facts/ and log/ only: ${path}`);
      }
    }
    const every = wanted.length === 0 || wanted.includes('.');
    const allFacts = every || wanted.includes('facts');
    const allLog = every || wanted.includes('log');
    // Files a path or a glob leaves out are not read at all.
    const chosen = (all: boolean, path: string) =>
      (all || wanted.includes(path)) && globsAllow(options.globs, path.slice(path.lastIndexOf('/') + 1));
    const facts = this.facts()
      .map((fact) => `facts/${fact.name}`)
      .filter((path) => chosen(allFacts, path))
      .map((path) => ({ path, text: readFileSync(join(this.dir, path), 'utf8') }));
    const log = this.logDays()
      .map((day) => `log/${day}.jsonl`)
      .filter((path) => chosen(allLog, path))
      .map((path) => {
        const text = readFileSync(join(this.dir, path), 'utf8');
        return { path, text, searched: (line: string) => isMessage(line) };
      });
    return rg([...facts, ...log], options);
  }

  /** Lines of MEMORY.md, a fact, a raw log file or an imported document, numbered from 1. */
  read(path: string, offset = 1, limit = READ_LIMIT): string {
    const clean = path.replace(/^\.\//, '');
    const allowed =
      (NOTES as readonly string[]).includes(clean) ||
      (/^facts\/[^/]+$/.test(clean) && FACT_NAME.test(clean.slice(6))) ||
      LOG_FILE.test(clean) ||
      (clean.startsWith(`${IMPORT_DIR}/`) && IMPORT_NAME.test(clean.slice(IMPORT_DIR.length + 1)));
    const full = join(this.dir, clean);
    if (!allowed || !existsSync(full) || !statSync(full).isFile()) {
      throw new MemoryError(`no such file in memory: ${path}`);
    }
    const lines = readFileSync(full, 'utf8').split('\n');
    if (lines.at(-1) === '') lines.pop();
    const start = Math.max(1, offset);
    return lines
      .slice(start - 1, start - 1 + limit)
      .map((line, i) => `${start + i}\t${line}`)
      .join('\n');
  }

  /** MEMORY.md, whole, as its MCP resource gives it. */
  note(name: Editable): string {
    return readFileSync(join(this.dir, name), 'utf8');
  }

  /** Replace oldString with newString in MEMORY.md. An empty oldString appends. */
  edit(file: string, oldString: string, newString: string, replaceAll = false): void {
    if (!(EDITABLE as readonly string[]).includes(file)) {
      throw new MemoryError(`only ${EDITABLE.join(', ')} can be edited; facts are written by dreaming`);
    }
    this.locked(() => this.editUnlocked(file, oldString, newString, replaceAll));
  }

  private editUnlocked(file: string, oldString: string, newString: string, replaceAll: boolean): void {
    const path = join(this.dir, file);
    const before = readFileSync(path, 'utf8');
    let after: string;
    if (oldString === '') {
      after = `${before}${before === '' || before.endsWith('\n') ? '' : '\n'}${newString}`;
      if (!after.endsWith('\n')) after += '\n';
    } else {
      const found = before.split(oldString).length - 1;
      if (found === 0) throw new MemoryError(`old_string not found in ${file}`);
      if (found > 1 && !replaceAll) {
        throw new MemoryError(`old_string appears ${found} times in ${file}; add context or set replace_all`);
      }
      after = replaceAll ? before.split(oldString).join(newString) : before.replace(oldString, () => newString);
    }
    // An edit that shortens is always taken, so a note left too long (moved from an earlier version) can be cut.
    const length = noteLength(after);
    if (length > MEMORY_MAX_CHARS && length > noteLength(before)) {
      throw new MemoryError(
        `${file} would be ${length} characters; it holds at most ${MEMORY_MAX_CHARS}. Shorten it in the same edit, or leave the detail to dreaming.`,
      );
    }
    this.write(file, after);
    this.commit(`memory: edit ${file}`, [file]);
  }

  /** Append one event to today's raw log. Returns where it went, e.g. "log/2026-12-02.jsonl#L7". */
  log(entry: LogEntry): string {
    return this.locked(() => {
      // The day is read inside the lock: an event that waited past midnight goes into the new day, never into
      // a day that dreaming may already have closed.
      const at = this.now();
      const file = `log/${dayOf(at)}.jsonl`;
      const path = join(this.dir, file);
      appendFileSync(path, `${JSON.stringify({ at: at.toISOString(), ...entry })}\n`, { mode: 0o600 });
      const lines = readFileSync(path, 'utf8').split('\n').length - 1;
      return `${file}#L${lines}`;
    });
  }

  /**
   * Keep a document the owner brings in from elsewhere under import/<name>, as it was given. The same text again
   * changes nothing; a new text replaces it (Git keeps the old one) and waits to be dreamed again.
   */
  importDocument(name: string, text: string): { source: string; changed: boolean } {
    if (!IMPORT_NAME.test(name)) {
      throw new MemoryError(`not an import name: ${JSON.stringify(name)}; give <origin>/<id>, e.g. "notes/cooking.md"`);
    }
    if (text.trim() === '') throw new MemoryError(`nothing to import for ${name}`);
    const source = `${IMPORT_SOURCE}${name}`;
    return this.locked(() => {
      const path = join(this.dir, IMPORT_DIR, name);
      const blocked = name
        .split('/')
        .map((_, i, parts) => join(this.dir, IMPORT_DIR, ...parts.slice(0, i + 1)))
        .some((at, i, all) => existsSync(at) && statSync(at).isDirectory() === (i === all.length - 1));
      if (blocked) throw new MemoryError(`cannot import ${name}: a document and a folder would share a name`);
      if (existsSync(path) && readFileSync(path, 'utf8') === text) return { source, changed: false };
      mkdirSync(join(path, '..'), { recursive: true, mode: 0o700 });
      this.write(`${IMPORT_DIR}/${name}`, text);
      this.commit(`memory: import ${name}`, [`${IMPORT_DIR}/${name}`]);
      return { source, changed: true };
    });
  }

  imports(): string[] {
    const root = join(this.dir, IMPORT_DIR);
    if (!existsSync(root)) return [];
    return readdirSync(root, { recursive: true, encoding: 'utf8' })
      .map((path) => path.split(sep).join('/'))
      .filter((name) => IMPORT_NAME.test(name) && !name.endsWith('.tmp') && statSync(join(root, name)).isFile())
      .sort();
  }

  imported(name: string): string {
    if (!IMPORT_NAME.test(name) || !this.imports().includes(name)) throw new MemoryError(`no such import: ${name}`);
    return readFileSync(join(this.dir, IMPORT_DIR, name), 'utf8');
  }

  /**
   * Run one write at a time across every memory process on this folder: each client may start its own
   * process, and an edit or a log line number must not be lost to another writing at the same moment.
   */
  locked<T>(run: () => T): T {
    const lock = join(this.dir, '.lock');
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        mkdirSync(lock, { mode: 0o700 });
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        if (Date.now() - statMtime(lock) > LOCK_STALE_MS) rmSync(lock, { recursive: true, force: true });
        else if (Date.now() > deadline) throw new MemoryError('the memory is busy; try again');
        else Atomics.wait(SLEEP, 0, 0, 10);
      }
    }
    try {
      return run();
    } finally {
      rmSync(lock, { recursive: true, force: true });
    }
  }

  /** Write a file whole (write then rename, so no reader sees half of it). Paths are relative to the folder. */
  write(relative: string, content: string): void {
    const path = join(this.dir, relative);
    const temp = `${path}.${process.pid}.tmp`;
    writeFileSync(temp, content, { mode: 0o600 });
    try {
      renameSync(temp, path);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
  }

  /**
   * Write several files whole, all or none: if one fails, those already written are put back as they were, so
   * a dream that failed half way can be applied again without applying anything twice.
   */
  writeAll(files: readonly (readonly [relative: string, content: string])[]): void {
    const before = files.map(([relative]) => {
      const path = join(this.dir, relative);
      return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
    });
    let done = 0;
    try {
      for (const [relative, content] of files) {
        this.write(relative, content);
        done++;
      }
    } catch (error) {
      for (let i = done - 1; i >= 0; i--) {
        const relative = files[i]?.[0] ?? '';
        const old = before[i];
        if (old === undefined) rmSync(join(this.dir, relative), { force: true });
        else this.write(relative, old);
      }
      throw error;
    }
  }

  writeFact(fact: Fact): void {
    if (!FACT_NAME.test(fact.name)) throw new MemoryError(`not a fact file name: ${fact.name}`);
    this.write(`facts/${fact.name}`, formatFact(fact));
  }

  /**
   * Commit the given paths (or everything) to the memory's Git history. History is best effort: false only when Git
   * is kept and the commit failed.
   */
  commit(message: string, paths?: string[]): boolean {
    if (!this.git) return true;
    try {
      // .night is a running dream's lock, never part of the memory.
      runGit(this.dir, ['add', '-A', '--', ...(paths ?? ['.', ':(exclude).night*'])]);
      const staged = runGit(this.dir, ['diff', '--cached', '--name-only']);
      if (staged.trim() === '' && paths) return true;
      runGit(this.dir, ['commit', '-q', '--allow-empty', '-m', message]);
      return true;
    } catch (error) {
      console.error(`memory: could not record "${message}" in Git: ${(error as Error).message}`);
      return false;
    }
  }
}

const SLEEP = new Int32Array(new SharedArrayBuffer(4));

/** Whether a raw log line is something said (a message), not a tool call or a session. */
function isMessage(line: string): boolean {
  try {
    return (JSON.parse(line) as { kind?: unknown }).kind === 'message';
  } catch {
    return false;
  }
}

function statMtime(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return Date.now();
  }
}

function hasGit(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    console.error('memory: git is not installed, so the memory keeps no history.');
    return false;
  }
}

function runGit(cwd: string, args: string[]): string {
  return execFileSync(
    'git',
    ['-c', 'user.name=memory', '-c', 'user.email=memory@localhost', '-c', 'commit.gpgsign=false', ...args],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
}
