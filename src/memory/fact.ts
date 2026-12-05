// One fact is one Markdown file in facts/, flat, with no folders. Its head says what kind of memory it is,
// where it came from and how strongly it is held; its body keeps the words in the language they were said in.
// There are no tags: names are in the text, and rg finds them there.
//
//   ---
//   kind: semantic
//   date: 2026-12-02
//   source: [log/2026-12-02.jsonl#L14]
//   S: 3.7145
//   D: 5.1618
//   last_used: 2026-12-02
//   ---
//   The owner waters the tomatoes every morning.
//
// The head is plain `key: value` lines (lists as [a, b]), read without a YAML library.

import { retrievability, type Strength } from './fsrs.ts';

/**
 * The three kinds of memory, and the only values `kind` may take.
 * - semantic: what is true of the owner and the people, projects, decisions and likes around them, whenever it was
 *   learned. Changed by overwriting. Facts about the owner themselves are semantic too.
 * - episodic: something that happened on a day. Episodes pile up; once they settle into something lasting, dreaming
 *   folds them into a semantic fact.
 * - procedural: how something is done.
 */
export const KINDS = ['semantic', 'episodic', 'procedural'] as const;
export type Kind = (typeof KINDS)[number];
export const isKind = (value: unknown): value is Kind => (KINDS as readonly unknown[]).includes(value);

export interface Fact extends Strength {
  /** File name inside facts/, e.g. "2026-12-02-tomatoes.md". */
  name: string;
  /** Which of the three kinds of memory it is. */
  kind: Kind;
  /** The day it was first written (YYYY-MM-DD); empty for a fact from an imported document, which has no date. */
  date: string;
  /** Where it came from, usually raw log lines such as "log/2026-12-02.jsonl#L14". */
  source: string[];
  /** The day it was last used or corrected (YYYY-MM-DD). Fading counts from here. */
  lastUsed: string;
  /** The fact itself, verbatim, in its own language. */
  text: string;
}

/** A plain file name: no folders, no leading dot, ends in .md. */
export const FACT_NAME = /^[\p{L}\p{N}][\p{L}\p{N}._-]*\.md$/u;
const DAY_MS = 24 * 60 * 60 * 1000;

export function parseFact(name: string, raw: string): Fact {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  const head = new Map<string, string>();
  for (const line of (match?.[1] ?? '').split(/\r?\n/)) {
    const at = line.indexOf(':');
    if (at > 0) head.set(line.slice(0, at).trim(), line.slice(at + 1).trim());
  }
  const date = head.get('date') ?? '';
  const s = Number(head.get('S'));
  const d = Number(head.get('D'));
  const kind = head.get('kind');
  return {
    name,
    // A fact from before kinds, or one written by hand without a valid kind, counts as semantic.
    kind: isKind(kind) ? kind : 'semantic',
    date,
    source: list(head.get('source')),
    // A hand-written fact without numbers counts as new: S of a first Good, middling difficulty.
    s: Number.isFinite(s) && s > 0 ? s : 3.7145,
    d: Number.isFinite(d) ? d : 5,
    lastUsed: head.get('last_used') || date,
    text: (match ? match[2] : raw)?.replace(/\s+$/, '') ?? '',
  };
}

export function formatFact(fact: Fact): string {
  return [
    '---',
    `kind: ${fact.kind}`,
    ...(fact.date ? [`date: ${fact.date}`] : []),
    `source: [${fact.source.join(', ')}]`,
    `S: ${round(fact.s)}`,
    `D: ${round(fact.d)}`,
    `last_used: ${fact.lastUsed}`,
    '---',
    fact.text,
    '',
  ].join('\n');
}

export function fromImportOnly(fact: Pick<Fact, 'source'>): boolean {
  return fact.source.length > 0 && fact.source.every((source) => source.startsWith('import:'));
}

/** How likely the fact can be recalled on this day (0..1). Facts sort by this, highest first. */
export function factR(fact: Fact, today: string): number {
  return retrievability(daysBetween(fact.lastUsed, today), fact.s);
}

/** Whole days from one YYYY-MM-DD to another; 0 when either is missing or the order is reversed. */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.max(0, Math.round((b - a) / DAY_MS));
}

/**
 * A fact file's text in today's head: no `about` line, and a valid `kind` (semantic when it had none or an unknown
 * one, put first). Every other line is kept as it was. A name the `about` tags held that the text does not mention
 * is added at the end of the text, so a search still finds the fact by it. Undefined when there is nothing to change.
 */
export function upgradeFact(raw: string): string | undefined {
  const match = /^---(\r?\n)([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(raw);
  if (!match) return undefined;
  const [, eol = '\n', head = '', body = ''] = match;
  const key = (line: string) => (line.includes(':') ? line.slice(0, line.indexOf(':')).trim() : '');
  const value = (line: string) => line.slice(line.indexOf(':') + 1).trim();
  const lines = head.split(/\r?\n/);
  const kinds = lines.filter((line) => key(line) === 'kind');
  const valid = kinds.length === 1 && isKind(value(kinds[0] ?? ''));
  const abouts = lines.filter((line) => key(line) === 'about');
  if (valid && abouts.length === 0) return undefined;
  const kept = lines.filter((line) => key(line) !== 'about' && (valid || key(line) !== 'kind'));
  const lower = body.toLowerCase();
  const unnamed = [...new Set(abouts.flatMap((line) => list(value(line))))].filter(
    (name) => !lower.includes(name.toLowerCase()),
  );
  const text = unnamed.length ? `${body.replace(/\s+$/, '')}${eol}${eol}About: ${unnamed.join(', ')}${eol}` : body;
  return `---${eol}${[...(valid ? [] : ['kind: semantic']), ...kept].join(eol)}${eol}---${eol}${text}`;
}

/** The owner's calendar day for a moment, in this machine's time zone. */
export function dayOf(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

function list(value: string | undefined): string[] {
  if (!value) return [];
  const inner = value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value;
  return inner
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function round(n: number): string {
  return String(Math.round(n * 10_000) / 10_000);
}
