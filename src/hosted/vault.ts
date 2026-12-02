// Hosted adapter: one Durable Object per owner. All of an owner's records and memories live in its SQLite storage.
import { DurableObject } from 'cloudflare:workers';
import type { MemoryStore, RecallInput, RememberInput } from '../memory/model.ts';
import { SqlMemoryStore } from '../memory/sql-store.ts';

export class MemoryVault extends DurableObject<Env> implements MemoryStore {
  private readonly store: SqlMemoryStore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new SqlMemoryStore({
      exec: (query, ...bindings) =>
        ctx.storage.sql.exec(query, ...bindings).toArray() as Record<string, string | number | null>[],
      transaction: (fn) => ctx.storage.transactionSync(fn),
    });
  }

  remember(input: RememberInput) {
    return this.store.remember(input);
  }

  recall(input: RecallInput) {
    return this.store.recall(input);
  }
}
