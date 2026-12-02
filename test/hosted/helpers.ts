import { DatabaseSync } from 'node:sqlite';
import { type Sql, SqlMemoryStore } from '../../src/hosted/memory/sql-store.ts';

/** The hosted adapter's store on an in-memory node:sqlite database, which speaks the same SQL as a Durable Object. */
function memorySql(): Sql {
  const db = new DatabaseSync(':memory:');
  return {
    exec: (query, ...bindings) => db.prepare(query).all(...bindings) as Record<string, string | number | null>[],
    transaction(fn) {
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
  };
}

/** A store with a clock the test moves by hand. */
export function storeWithClock(start = Date.UTC(2026, 10, 29)) {
  const clock = { now: start };
  const store = new SqlMemoryStore(memorySql(), () => clock.now);
  return { store, clock };
}

export const DAY = 24 * 60 * 60 * 1000;
