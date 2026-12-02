import { openSqlite } from '../src/local/sqlite.ts';
import { SqlMemoryStore } from '../src/memory/sql-store.ts';

/** A store on an in-memory SQLite database, with a clock the test moves by hand. */
export function storeWithClock(start = Date.UTC(2026, 10, 29)) {
  const clock = { now: start };
  const store = new SqlMemoryStore(openSqlite(':memory:'), () => clock.now);
  return { store, clock };
}

export const DAY = 24 * 60 * 60 * 1000;
