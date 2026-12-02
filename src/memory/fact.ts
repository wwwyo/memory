// One fact is one Markdown file in facts/, flat, with no folders or kinds. Its head says what it is about,
// where it came from and how strongly it is held; its body keeps the words in the language they were said in.
//
//   ---
//   about: [owner, garden]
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

export interface Fact extends Strength {
  /** File name inside facts/, e.g. "2026-12-02-tomatoes.md". */
  name: string;
  /** Cross-cutting tags: the people and projects it is about. */
  about: string[];
  /** The day it was first written (YYYY-MM-DD). */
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
  return {
    name,
    about: list(head.get('about')),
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
    `about: [${fact.about.join(', ')}]`,
    `date: ${fact.date}`,
    `source: [${fact.source.join(', ')}]`,
    `S: ${round(fact.s)}`,
    `D: ${round(fact.d)}`,
    `last_used: ${fact.lastUsed}`,
    '---',
    fact.text,
    '',
  ].join('\n');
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
