// Dreaming: turning a day of raw log into facts. The only way facts are written.
//
// For each day it (1) finds in the raw log which facts were used and which were corrected, (2) overwrites
// corrected facts, (3) adds new facts and merges events, (4) updates every graded fact's S and D, and
// (5) rewrites MEMORY.md. Nothing is deleted. Every fact it writes is semantic, episodic or procedural, and
// a plan with any other kind is refused whole.
//
// How a use counts. A fact that only came up in a search (rg) is not a use. A fact an AI read is a weak use,
// graded Hard, found in the raw log without judgment. A fact the day's replies actually relied on is a strong
// use, graded Good; that takes judgment, so it is the plan's "used". A corrected fact is graded Again.
//
// Steps 1, 3 and 5 need judgment: reading a conversation and deciding what changed. A client's model does
// that and answers with a NightPlan (dream.ts, plan.ts). applyNight does the rest, the same way every time,
// and checks the whole plan before it writes anything.

import { daysBetween, FACT_NAME, type Fact, formatFact, isKind, KINDS, type Kind } from '../memory/fact.ts';
import { AGAIN, EASY, GOOD, HARD, initial, review } from '../memory/fsrs.ts';
import { MEMORY_MAX_CHARS, type Memory, noteLength, PlanRefused } from '../memory/memory.ts';

/** What one night decided. File names are names inside facts/. */
export interface NightPlan {
  /** Facts the day's replies relied on and did not correct: graded Good. */
  used?: string[];
  /** Facts that were corrected or merged: rewritten in place and graded Again. */
  overwrite?: { name: string; text: string; kind?: Kind; source?: string[] }[];
  /** New facts. One the owner asked to keep ("don't forget") starts at Easy, the rest at Good. */
  add?: { name?: string; text: string; kind: Kind; source: string[]; keep?: boolean }[];
  /** The new MEMORY.md, at most 8,000 characters. */
  memory?: string;
}

export interface NightResult {
  graded: number;
  overwritten: number;
  added: string[];
}

export interface NightOptions {
  /** The day of raw log the plan is for (default today): new facts carry it as their date. */
  day?: string;
  /** Facts read that day (a weak use): graded Hard unless the plan used or overwrote them. Asked inside the lock. */
  read?: () => string[];
  /** Files written in the same lock and the same commit, so a day's progress is recorded with its facts. */
  files?: Record<string, string>;
  /** The plan is for an imported document, not a day: new facts get no date and are named <origin>-NNN.md. */
  imported?: string;
}

/** Apply one day's plan. The whole plan is checked before anything is written. */
export function applyNight(memory: Memory, plan: NightPlan, options: NightOptions = {}): NightResult {
  const { day = memory.today(), read = () => [], files = {}, imported } = options;
  return memory.locked(() => applyLocked(memory, plan, day, read(), files, imported));
}

function applyLocked(
  memory: Memory,
  plan: NightPlan,
  day: string,
  read: string[],
  files: Record<string, string>,
  imported: string | undefined,
): NightResult {
  const known = new Map(memory.facts().map((fact) => [fact.name, fact]));
  const find = (name: string): Fact => {
    const fact = known.get(name);
    if (!fact) throw new PlanRefused(`no such fact: ${name}`);
    return fact;
  };
  if (plan.memory !== undefined && noteLength(plan.memory) > MEMORY_MAX_CHARS) {
    throw new PlanRefused(`MEMORY.md holds at most ${MEMORY_MAX_CHARS} characters`);
  }
  // Check the whole plan before writing anything, so a bad plan leaves the memory as it was.
  for (const name of [...(plan.used ?? []), ...(plan.overwrite ?? []).map((o) => o.name)]) find(name);
  const rewritten = new Set<string>();
  for (const change of plan.overwrite ?? []) {
    if (rewritten.has(change.name)) throw new PlanRefused(`fact ${change.name} is overwritten twice`);
    rewritten.add(change.name);
    if (change.kind !== undefined) checkKind(change.kind);
    checkSources(change.source);
  }
  const named = new Set<string>();
  for (const fresh of plan.add ?? []) {
    if (fresh.name !== undefined) {
      if (!FACT_NAME.test(fresh.name) || known.has(fresh.name) || named.has(fresh.name)) {
        throw new PlanRefused(`cannot add fact ${fresh.name}`);
      }
      named.add(fresh.name);
    }
    checkKind(fresh.kind);
    checkSources(fresh.source);
  }

  // Every file is written at the end, all or none, so a plan that fails half way can be applied again.
  const writes: [string, string][] = [];
  const writeFact = (fact: Fact) => writes.push([`facts/${fact.name}`, formatFact(fact)]);
  const overwritten = new Set((plan.overwrite ?? []).map((o) => o.name));
  let graded = 0;
  for (const name of new Set(plan.used ?? [])) {
    if (overwritten.has(name)) continue; // a correction outweighs a use the same day
    const fact = find(name);
    writeFact({
      ...fact,
      ...review(fact, daysBetween(fact.lastUsed, day), GOOD),
      lastUsed: later(fact.lastUsed, day),
    });
    graded++;
  }
  const used = new Set(plan.used ?? []);
  for (const name of new Set(read)) {
    const fact = known.get(name);
    // A fact read that day may have been renamed or never existed (a typo in a read); it is skipped then.
    if (!fact || used.has(name) || overwritten.has(name)) continue;
    writeFact({
      ...fact,
      ...review(fact, daysBetween(fact.lastUsed, day), HARD),
      lastUsed: later(fact.lastUsed, day),
    });
    graded++;
  }
  for (const change of plan.overwrite ?? []) {
    const fact = find(change.name);
    const rewrite = {
      ...fact,
      text: change.text,
      kind: change.kind ?? fact.kind,
      source: [...new Set([...fact.source, ...(change.source ?? [])])],
    };
    if (imported !== undefined) {
      writeFact(rewrite);
      continue;
    }
    writeFact({
      ...rewrite,
      ...review(fact, daysBetween(fact.lastUsed, day), AGAIN),
      date: fact.date || day,
      lastUsed: later(fact.lastUsed, day),
    });
    graded++;
  }
  const added: string[] = [];
  for (const fresh of plan.add ?? []) {
    const name = fresh.name ?? freeName(imported?.split('/')[0] ?? day, known, named);
    if (!FACT_NAME.test(name) || known.has(name)) throw new PlanRefused(`cannot add fact ${name}`);
    const fact: Fact = {
      name,
      ...initial(fresh.keep ? EASY : GOOD),
      kind: fresh.kind,
      date: imported === undefined ? day : '',
      source: fresh.source,
      lastUsed: day,
      text: fresh.text,
    };
    writeFact(fact);
    known.set(name, fact);
    added.push(name);
  }
  if (plan.memory !== undefined) writes.push(['MEMORY.md', withNewline(plan.memory)]);
  writes.push(...Object.entries(files));
  memory.writeAll(writes);
  memory.commit(`memory: dreaming ${imported ?? day}`);
  return { graded, overwritten: overwritten.size, added };
}

function freeName(prefix: string, taken: Map<string, Fact>, reserved: Set<string>): string {
  for (let i = 1; ; i++) {
    const name = `${prefix}-${String(i).padStart(3, '0')}.md`;
    if (!taken.has(name) && !reserved.has(name)) return name;
  }
}

/** Only the three kinds are written; anything else, such as "self", refuses the plan. */
function checkKind(kind: unknown): void {
  if (!isKind(kind)) throw new PlanRefused(`not a kind: ${JSON.stringify(kind)}; a fact is ${KINDS.join(', ')}`);
}

/** A head list is written as [a, b] on one line, so its values cannot hold commas, brackets or line breaks. */
function checkSources(values: readonly string[] | undefined): void {
  for (const value of values ?? []) {
    if (value.trim() === '' || /[,[\]\r\n]/.test(value))
      throw new PlanRefused(`not a source: ${JSON.stringify(value)}`);
  }
}

/** A night run late for an earlier day must not move a fact's last use back. */
function later(a: string, b: string): string {
  return a > b ? a : b;
}

function withNewline(text: string): string {
  return text.endsWith('\n') ? text : `${text}\n`;
}
