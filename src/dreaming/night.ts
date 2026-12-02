// Dreaming: the nightly job inside seahorse that turns the day's raw log into facts. It is not an MCP tool.
//
// Each night it (1) finds in the raw log which facts were used and which were corrected, (2) overwrites
// corrected facts, (3) adds new facts and merges events, (4) updates every graded fact's S and D, and
// (5) rewrites USER.md and MEMORY.md. Nothing is deleted.
//
// Steps 1, 3 and 5 need judgment: reading a conversation and deciding what changed. That sits behind the
// Dreamer interface (dreamer.ts asks a model, model.ts says which one). applyNight does the rest, the same
// way every night, and checks the whole plan before it writes anything.

import { daysBetween, FACT_NAME, type Fact } from '../memory/fact.ts';
import { AGAIN, EASY, GOOD, initial, review } from '../memory/fsrs.ts';
import { type Memory, MemoryError, USER_MAX_CHARS } from '../memory/memory.ts';

/** What one night decided. File names are names inside facts/. */
export interface NightPlan {
  /** Facts that were used and not corrected: graded Good. */
  used?: string[];
  /** Facts that were corrected or merged: rewritten in place and graded Again. */
  overwrite?: { name: string; text: string; about?: string[]; source?: string[] }[];
  /** New facts. One the owner asked to keep ("don't forget") starts at Easy, the rest at Good. */
  add?: { name?: string; text: string; about?: string[]; source: string[]; keep?: boolean }[];
  /** The new USER.md, at most 4,000 characters. */
  user?: string;
  /** The new MEMORY.md. */
  memory?: string;
}

/** Reads a day of raw log and the memory, and decides the night's plan. */
export interface Dreamer {
  plan(input: { day: string; memory: Memory }): Promise<NightPlan>;
}

export interface NightResult {
  graded: number;
  overwritten: number;
  added: string[];
}

/**
 * Apply one night's plan for the given day of raw log (default today): new facts carry that day as their date.
 * `files` are written in the same lock and the same commit, so a night's progress is recorded with its facts.
 */
export function applyNight(
  memory: Memory,
  plan: NightPlan,
  day = memory.today(),
  files: Record<string, string> = {},
): NightResult {
  return memory.locked(() => applyLocked(memory, plan, day, files));
}

function applyLocked(memory: Memory, plan: NightPlan, day: string, files: Record<string, string>): NightResult {
  const known = new Map(memory.facts().map((fact) => [fact.name, fact]));
  const find = (name: string): Fact => {
    const fact = known.get(name);
    if (!fact) throw new MemoryError(`no such fact: ${name}`);
    return fact;
  };
  if (plan.user !== undefined && [...plan.user].length > USER_MAX_CHARS) {
    throw new MemoryError(`USER.md holds at most ${USER_MAX_CHARS} characters`);
  }
  // Check the whole plan before writing anything, so a bad plan leaves the memory as it was.
  for (const name of [...(plan.used ?? []), ...(plan.overwrite ?? []).map((o) => o.name)]) find(name);
  const rewritten = new Set<string>();
  for (const change of plan.overwrite ?? []) {
    if (rewritten.has(change.name)) throw new MemoryError(`fact ${change.name} is overwritten twice`);
    rewritten.add(change.name);
    checkTags(change.about);
    checkTags(change.source);
  }
  const named = new Set<string>();
  for (const fresh of plan.add ?? []) {
    if (fresh.name !== undefined) {
      if (!FACT_NAME.test(fresh.name) || known.has(fresh.name) || named.has(fresh.name)) {
        throw new MemoryError(`cannot add fact ${fresh.name}`);
      }
      named.add(fresh.name);
    }
    checkTags(fresh.about);
    checkTags(fresh.source);
  }

  const overwritten = new Set((plan.overwrite ?? []).map((o) => o.name));
  let graded = 0;
  for (const name of new Set(plan.used ?? [])) {
    if (overwritten.has(name)) continue; // a correction outweighs a use the same day
    const fact = find(name);
    memory.writeFact({
      ...fact,
      ...review(fact, daysBetween(fact.lastUsed, day), GOOD),
      lastUsed: later(fact.lastUsed, day),
    });
    graded++;
  }
  for (const change of plan.overwrite ?? []) {
    const fact = find(change.name);
    memory.writeFact({
      ...fact,
      ...review(fact, daysBetween(fact.lastUsed, day), AGAIN),
      text: change.text,
      about: change.about ?? fact.about,
      source: [...new Set([...fact.source, ...(change.source ?? [])])],
      lastUsed: later(fact.lastUsed, day),
    });
    graded++;
  }
  const added: string[] = [];
  for (const fresh of plan.add ?? []) {
    const name = fresh.name ?? freeName(day, known, named);
    if (!FACT_NAME.test(name) || known.has(name)) throw new MemoryError(`cannot add fact ${name}`);
    const fact: Fact = {
      name,
      ...initial(fresh.keep ? EASY : GOOD),
      about: fresh.about ?? [],
      date: day,
      source: fresh.source,
      lastUsed: day,
      text: fresh.text,
    };
    memory.writeFact(fact);
    known.set(name, fact);
    added.push(name);
  }
  if (plan.user !== undefined) memory.write('USER.md', withNewline(plan.user));
  if (plan.memory !== undefined) memory.write('MEMORY.md', withNewline(plan.memory));
  for (const [path, content] of Object.entries(files)) memory.write(path, content);
  memory.commit(`seahorse: dreaming ${day}`);
  return { graded, overwritten: overwritten.size, added };
}

function freeName(day: string, taken: Map<string, Fact>, reserved: Set<string>): string {
  for (let i = 1; ; i++) {
    const name = `${day}-${String(i).padStart(3, '0')}.md`;
    if (!taken.has(name) && !reserved.has(name)) return name;
  }
}

/** A head list is written as [a, b] on one line, so its values cannot hold commas, brackets or line breaks. */
function checkTags(values: readonly string[] | undefined): void {
  for (const value of values ?? []) {
    if (value.trim() === '' || /[,[\]\r\n]/.test(value))
      throw new MemoryError(`not a tag or source: ${JSON.stringify(value)}`);
  }
}

/** A night run late for an earlier day must not move a fact's last use back. */
function later(a: string, b: string): string {
  return a > b ? a : b;
}

function withNewline(text: string): string {
  return text.endsWith('\n') ? text : `${text}\n`;
}
