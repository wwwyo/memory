// The one implementation of MemoryStore. It speaks plain SQLite through a tiny `Sql` interface, so the
// same code runs on a local SQLite file (src/local/sqlite.ts) and inside the hosted Durable Object.
import type {
  Memory,
  MemoryRecord,
  MemoryStore,
  RecallHit,
  RecallInput,
  RememberInput,
  RememberResult,
  Source,
} from './model.ts';
import { relevance } from './relevance.ts';
import { strength } from './strength.ts';

export type SqlValue = string | number | null;

/** Plain SQLite. Statements in one call must not await in between. */
export interface Sql {
  /** Runs one statement and returns its rows. */
  exec(query: string, ...bindings: SqlValue[]): Record<string, SqlValue>[];
  /** Runs `fn` in one transaction: all of its statements land, or none do. */
  transaction<T>(fn: () => T): T;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS records (
    id TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    speaker TEXT NOT NULL,
    text TEXT NOT NULL,
    lang TEXT,
    source_kind TEXT NOT NULL,
    source_client TEXT NOT NULL,
    conversation_id TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS memories (
    id TEXT PRIMARY KEY,
    content TEXT NOT NULL,
    lang TEXT,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL,
    uses INTEGER NOT NULL DEFAULT 0,
    superseded_by TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS evidence (
    memory_id TEXT NOT NULL,
    record_id TEXT NOT NULL,
    PRIMARY KEY (memory_id, record_id)
  )`,
];

export const DEFAULT_RECALL_LIMIT = 5;

export class SqlMemoryStore implements MemoryStore {
  private readonly sql: Sql;
  private readonly now: () => number;

  constructor(sql: Sql, now: () => number = Date.now) {
    this.sql = sql;
    this.now = now;
    sql.transaction(() => {
      for (const statement of SCHEMA) sql.exec(statement);
    });
  }

  async remember(input: RememberInput): Promise<RememberResult> {
    const now = this.now();
    const record: MemoryRecord = {
      id: crypto.randomUUID(),
      at: input.at ?? now,
      speaker: input.speaker,
      text: input.text,
      lang: input.lang,
      source: input.source,
    };
    const memoryId = crypto.randomUUID();

    // One transaction: several AI clients may write to the same file at once, and a memory must
    // never land without its record and evidence.
    const superseded = this.sql.transaction(() => {
      this.sql.exec(
        'INSERT INTO records (id, at, speaker, text, lang, source_kind, source_client, conversation_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        record.id,
        record.at,
        record.speaker,
        record.text,
        record.lang ?? null,
        record.source.kind,
        record.source.client,
        record.source.conversationId ?? null,
      );
      // For now a memory is the record itself. Consolidating records into meaning comes later,
      // and must keep pointing back to the records through `evidence`.
      this.sql.exec(
        'INSERT INTO memories (id, content, lang, created_at, last_used_at, uses) VALUES (?, ?, ?, ?, ?, 0)',
        memoryId,
        record.text,
        record.lang ?? null,
        now,
        now,
      );
      this.sql.exec('INSERT INTO evidence (memory_id, record_id) VALUES (?, ?)', memoryId, record.id);

      // Forgetting is overwriting: the old memory stays on disk but is no longer recalled.
      const done: string[] = [];
      for (const id of new Set(input.supersedes ?? [])) {
        const rows = this.sql.exec(
          'UPDATE memories SET superseded_by = ? WHERE id = ? AND superseded_by IS NULL RETURNING id',
          memoryId,
          id,
        );
        if (rows.length > 0) done.push(id);
      }
      return done;
    });

    return { memoryId, recordId: record.id, superseded };
  }

  async recall(input: RecallInput): Promise<RecallHit[]> {
    const now = this.now();
    const limit = input.limit ?? DEFAULT_RECALL_LIMIT;

    return this.sql.transaction(() => this.recallNow(input.query, limit, now));
  }

  private recallNow(query: string, limit: number, now: number): RecallHit[] {
    // Scaffold: score every live memory in memory. Replace with an index once there is real volume.
    const ranked = this.sql
      .exec('SELECT * FROM memories WHERE superseded_by IS NULL')
      .map(toMemoryRow)
      .map((m) => {
        const r = relevance(query, m.content);
        const s = strength({ now, lastUsedAt: m.lastUsedAt, uses: m.uses });
        return { m, relevance: r, strength: s, score: r * s };
      })
      .filter((x) => x.relevance > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    return ranked.map(({ m, relevance, strength }) => {
      // Recalling a memory is using it: it grows stronger and starts fading again from now.
      this.sql.exec('UPDATE memories SET uses = uses + 1, last_used_at = ? WHERE id = ?', now, m.id);
      return {
        memoryId: m.id,
        content: m.content,
        lang: m.lang,
        strength,
        relevance,
        sources: this.sourcesOf(m.id),
      };
    });
  }

  private sourcesOf(memoryId: string): MemoryRecord[] {
    return this.sql
      .exec(
        'SELECT r.* FROM records r JOIN evidence e ON e.record_id = r.id WHERE e.memory_id = ? ORDER BY r.at',
        memoryId,
      )
      .map(toRecord);
  }
}

type MemoryRow = Omit<Memory, 'evidence'>;

function toMemoryRow(row: Record<string, SqlValue>): MemoryRow {
  return {
    id: String(row.id),
    content: String(row.content),
    lang: optional(row.lang),
    createdAt: Number(row.created_at),
    lastUsedAt: Number(row.last_used_at),
    uses: Number(row.uses),
    supersededBy: optional(row.superseded_by),
  };
}

function toRecord(row: Record<string, SqlValue>): MemoryRecord {
  const source: Source = {
    kind: String(row.source_kind) as Source['kind'],
    client: String(row.source_client),
    conversationId: optional(row.conversation_id),
  };
  return {
    id: String(row.id),
    at: Number(row.at),
    speaker: String(row.speaker),
    text: String(row.text),
    lang: optional(row.lang),
    source,
  };
}

function optional(value: SqlValue | undefined): string | undefined {
  return value === null || value === undefined ? undefined : String(value);
}
