import { DatabaseSync } from 'node:sqlite';
import type { Sql, SqlValue } from '../src/memory/sql-store.ts';
import { SqlMemoryStore } from '../src/memory/sql-store.ts';

/** node:sqlite behind the same `Sql` interface the Durable Object provides. */
export function memorySql(): Sql {
  const db = new DatabaseSync(':memory:');
  return {
    exec: (query, ...bindings) => db.prepare(query).all(...bindings) as Record<string, SqlValue>[],
  };
}

/** A store with a clock the test moves by hand. */
export function storeWithClock(start = Date.UTC(2026, 10, 29)) {
  const clock = { now: start };
  const store = new SqlMemoryStore(memorySql(), () => clock.now);
  return { store, clock };
}

export const DAY = 24 * 60 * 60 * 1000;
