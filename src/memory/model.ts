// The shape of a memory. The rules seahorse keeps are written here, next to the types that carry them.
//
// 1. Keep everything, forever. Records are append-only and nothing is ever deleted.
// 2. Forgetting is overwriting. A newer memory supersedes an older one, the way a person corrects
//    themselves in conversation. There is no delete command, password or folder to sort into.
// 3. Strength changes without rules. Memories fade when unused and grow stronger the more they come
//    up, by one formula with no branches (strength.ts).
// 4. Every memory points back to the original records it came from, so a wrong recall can be checked
//    against what was actually said, and every recall shows where it came from.
// 5. Memories stay in the language they were spoken in. Nothing is translated.

/** Where an original record came from. */
export interface Source {
  /** How it was captured: typed chat, always-on voice, or the result of a tool call. */
  kind: 'chat' | 'voice' | 'tool';
  /** The client that sent it, e.g. "jarvis" or "claude-code". */
  client: string;
  /** The client's own id for the conversation, if it has one. */
  conversationId?: string;
}

/** What was actually said, verbatim. Append-only: never edited, never deleted. */
export interface MemoryRecord {
  id: string;
  /** Unix time in milliseconds when it was said. */
  at: number;
  /** Who said it, as the client names them (e.g. "owner", "assistant"). */
  speaker: string;
  /** The words exactly as spoken, in the original language. */
  text: string;
  /** BCP 47 tag of the spoken language, when the client knows it. Never used to translate. */
  lang?: string;
  source: Source;
}

/** A memory grown from records. Superseded memories are kept but no longer recalled. */
export interface Memory {
  id: string;
  /** In the language it was spoken in. For now this is the record's text; consolidation comes later. */
  content: string;
  lang?: string;
  /** The records this memory rests on. Never empty: a memory without evidence cannot be checked. */
  evidence: [string, ...string[]];
  createdAt: number;
  /** Last time it was recalled or created. Drives fading. */
  lastUsedAt: number;
  /** How many times it has been recalled. Drives strengthening. */
  uses: number;
  /** The memory that overwrote this one, if any. */
  supersededBy?: string;
}

export interface RememberInput {
  /** The words exactly as spoken. Do not translate or summarise. */
  text: string;
  speaker: string;
  source: Source;
  lang?: string;
  /** When it was said (ms). Defaults to now. */
  at?: number;
  /** Ids of memories this one overwrites (forgetting = overwriting). */
  supersedes?: string[];
}

export interface RememberResult {
  memoryId: string;
  recordId: string;
  /** The ids that were actually overwritten (unknown or already overwritten ids are skipped). */
  superseded: string[];
}

export interface RecallInput {
  query: string;
  /** At most this many memories. */
  limit?: number;
}

/** One recalled memory, always with the original records it came from. */
export interface RecallHit {
  memoryId: string;
  content: string;
  lang?: string;
  /** 0..1, how strongly it is held right now (before this recall strengthened it). */
  strength: number;
  /** 0..1, how well it matches the query. */
  relevance: number;
  /** The original records, so the caller can check the memory and say where it came from. */
  sources: MemoryRecord[];
}

/** What every backing store offers. The MCP tools only see this. */
export interface MemoryStore {
  remember(input: RememberInput): Promise<RememberResult>;
  recall(input: RecallInput): Promise<RecallHit[]>;
}
