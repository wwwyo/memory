// A SQLite file on the owner's machine, behind the same `Sql` interface the store uses everywhere.
import { chmodSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Sql, SqlValue } from '../memory/sql-store.ts';

/** `$SEAHORSE_DB`, else `~/.seahorse/memory.db`. Every client on the machine shares this one file. */
export function defaultDbPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.SEAHORSE_DB || join(homedir(), '.seahorse', 'memory.db');
}

/**
 * Opens (or creates) the database. The folder is private to the owner (0700) and the file too (0600).
 * WAL and a busy timeout let several clients, each with its own seahorse process, use the file at once.
 */
export function openSqlite(path: string): Sql & { close(): void } {
  const inMemory = path === ':memory:';
  if (!inMemory) mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  if (!inMemory) {
    chmodSync(path, 0o600);
    db.exec('PRAGMA journal_mode = WAL');
  }
  db.exec('PRAGMA busy_timeout = 5000');

  return {
    exec: (query, ...bindings) => db.prepare(query).all(...bindings) as Record<string, SqlValue>[],
    transaction(fn) {
      // IMMEDIATE takes the write lock up front, so two processes never both read and then both write.
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = fn();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => db.close(),
  };
}
