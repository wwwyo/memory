// The memory is a folder of plain files, kept in Git:
//
//   USER.md     what an AI should always know about the owner  a resource to load at the start, editable, at most 4,000 characters
//   MEMORY.md   the most important points and a table of contents; a resource; read before searching; editable
//   facts/      one fact per Markdown file, flat (fact.ts)     written only by dreaming
//   log/        the raw log, one JSON line per event per day   append-only, never changed
//
// The rules seahorse keeps:
// 1. Keep everything. The raw log is append-only and nothing is ever deleted.
// 2. Forgetting is overwriting. A corrected fact is rewritten in place; Git keeps what it said before.
// 3. Strength comes from FSRS (fsrs.ts). Unused facts are kept and only sink in the ranking.
// 4. Every fact points back to the raw log lines it came from.
// 5. Facts stay in the language they were said in. Nothing is translated.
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
import { join } from 'node:path';
import { dayOf, FACT_NAME, type Fact, factR, formatFact, parseFact } from './fact.ts';
import { parseRgArgs, type RgResult, rg } from './rg.ts';

/** The two notes at the top of the folder: offered as MCP resources and editable. */
export const NOTES = ['USER.md', 'MEMORY.md'] as const;
export const EDITABLE = NOTES;
export type Editable = (typeof EDITABLE)[number];
export const USER_MAX_CHARS = 4_000;
const READ_LIMIT = 2_000;
/** How long to wait for another process's write, and when a left-over lock counts as stale. */
const LOCK_WAIT_MS = 10_000;
const LOCK_STALE_MS = 30_000;

const STARTERS: Record<(typeof NOTES)[number], string> = {
  'USER.md': '# USER\n\nWhat an AI should always know about the owner. Rewritten when the memory dreams.\n',
  'MEMORY.md': '# MEMORY\n\nThe most important points, and what is in this memory.\n',
};

export class MemoryError extends Error {}

/** One event in the raw log. */
export type LogEntry =
  | { kind: 'message'; speaker: string; text: string; client?: string; conversation?: string }
  | { kind: 'tool'; tool: string; args: unknown; files?: string[] }
  /** A client started a session (an MCP connection). dream_status counts these, so a client can tell how much the memory was used. */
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
          console.error(`seahorse: could not start the memory's Git history: ${(error as Error).message}`);
          // Without its own .git, Git would commit into a repository above the folder.
          this.git = false;
          return;
        }
        this.commit('seahorse: start the memory');
      });
    }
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

  /** Search facts with ripgrep's arguments. Throws RgUsageError on arguments it does not take. */
  rg(args: readonly string[]): RgResult {
    const options = parseRgArgs(args);
    const wanted = options.paths.map((p) => p.replace(/^\.\//, '').replace(/\/+$/, ''));
    for (const path of wanted) {
      if (!(path === 'facts' || path === '.' || /^facts\/[^/]+$/.test(path))) {
        throw new MemoryError(`rg searches facts/ only: ${path}`);
      }
    }
    const all = wanted.length === 0 || wanted.includes('facts') || wanted.includes('.');
    const files = this.facts()
      .map((fact) => ({ path: `facts/${fact.name}`, name: fact.name }))
      .filter((f) => all || wanted.includes(f.path))
      .map((f) => ({ path: f.path, text: readFileSync(join(this.dir, f.path), 'utf8') }));
    return rg(files, options);
  }

  /** Lines of USER.md or MEMORY.md, a fact, or a raw log file, numbered from 1. */
  read(path: string, offset = 1, limit = READ_LIMIT): string {
    const clean = path.replace(/^\.\//, '');
    const allowed =
      (NOTES as readonly string[]).includes(clean) ||
      (/^facts\/[^/]+$/.test(clean) && FACT_NAME.test(clean.slice(6))) ||
      /^log\/\d{4}-\d{2}-\d{2}\.jsonl$/.test(clean);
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

  /** USER.md or MEMORY.md, whole, as an MCP resource gives it. */
  note(name: Editable): string {
    return readFileSync(join(this.dir, name), 'utf8');
  }

  /** Replace oldString with newString in USER.md or MEMORY.md. An empty oldString appends. */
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
    if (file === 'USER.md' && [...after].length > USER_MAX_CHARS) {
      throw new MemoryError(`USER.md would be ${[...after].length} characters; it holds at most ${USER_MAX_CHARS}`);
    }
    this.write(file, after);
    this.commit(`seahorse: edit ${file}`, [file]);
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
   * Run one write at a time across every seahorse process on this folder: each client may start its own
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

  /** Commit the given paths (or everything) to the memory's Git history. History is best effort. */
  commit(message: string, paths?: string[]): void {
    if (!this.git) return;
    try {
      // .night is a running dream's lock, never part of the memory.
      runGit(this.dir, ['add', '-A', '--', ...(paths ?? ['.', ':(exclude).night*'])]);
      const staged = runGit(this.dir, ['diff', '--cached', '--name-only']);
      if (staged.trim() === '' && paths) return;
      runGit(this.dir, ['commit', '-q', '--allow-empty', '-m', message]);
    } catch (error) {
      console.error(`seahorse: could not record "${message}" in Git: ${(error as Error).message}`);
    }
  }
}

const SLEEP = new Int32Array(new SharedArrayBuffer(4));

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
    console.error('seahorse: git is not installed, so the memory keeps no history.');
    return false;
  }
}

function runGit(cwd: string, args: string[]): string {
  return execFileSync(
    'git',
    ['-c', 'user.name=seahorse', '-c', 'user.email=seahorse@localhost', '-c', 'commit.gpgsign=false', ...args],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
}
