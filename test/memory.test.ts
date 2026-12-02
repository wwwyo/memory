import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { applyNight } from '../src/dreaming/night.ts';
import { formatFact, parseFact } from '../src/memory/fact.ts';
import { AGAIN, EASY, GOOD, initial, retrievability, review } from '../src/memory/fsrs.ts';
import { Memory } from '../src/memory/memory.ts';
import { parseRgArgs, RgUsageError } from '../src/memory/rg.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** A memory folder with a clock the test moves by hand. */
function memoryAt(day: string, git = false) {
  const dir = mkdtempSync(join(tmpdir(), 'seahorse-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const clock = { now: new Date(`${day}T12:00:00`) };
  return { memory: new Memory(dir, { now: () => clock.now, git }), clock, dir };
}

const fact = (name: string, text: string, s: number, lastUsed: string) =>
  formatFact({
    name,
    about: ['owner'],
    date: '2026-11-01',
    source: ['log/2026-11-01.jsonl#L1'],
    s,
    d: 5,
    lastUsed,
    text,
  });

test('R is 90% after S days, and falls with time', () => {
  expect(retrievability(10, 10)).toBeCloseTo(0.9, 10);
  expect(retrievability(0, 10)).toBe(1);
  expect(retrievability(30, 10)).toBeLessThan(retrievability(10, 10));
});

test('Good grows stability, Again shrinks it, Easy starts higher than Good', () => {
  const start = initial(GOOD);
  expect(initial(EASY).s).toBeGreaterThan(start.s);
  expect(review(start, start.s, GOOD).s).toBeGreaterThan(start.s);
  expect(review(start, start.s, AGAIN).s).toBeLessThan(start.s);
  expect(review(start, start.s, AGAIN).d).toBeGreaterThan(start.d);
});

test('a fact file reads back as it was written', () => {
  const text = fact('cat.md', '猫の名前はモチ', 3.7145, '2026-11-02');
  const parsed = parseFact('cat.md', text);
  expect(parsed).toMatchObject({ about: ['owner'], source: ['log/2026-11-01.jsonl#L1'], lastUsed: '2026-11-02' });
  expect(parsed.text).toBe('猫の名前はモチ');
  expect(formatFact(parsed)).toBe(text);
});

test('rg prints ripgrep output with the most retrievable file first', () => {
  const { memory } = memoryAt('2026-12-02');
  memory.write('facts/old.md', fact('old.md', 'tomato: last summer', 3, '2026-11-01'));
  memory.write('facts/fresh.md', fact('fresh.md', 'tomato: every morning', 3, '2026-12-01'));
  expect(memory.rg(['tomato']).output).toBe(
    'facts/fresh.md:9:tomato: every morning\nfacts/old.md:9:tomato: last summer\n',
  );
  expect(memory.rg(['-l', 'TOMATO', '-i']).files).toEqual(['facts/fresh.md', 'facts/old.md']);
  expect(memory.rg(['-c', 'tomato', 'facts/old.md']).output).toBe('facts/old.md:1\n');
  expect(memory.rg(['-C1', 'every']).output).toBe('facts/fresh.md-8----\nfacts/fresh.md:9:tomato: every morning\n');
  expect(memory.rg(['-o', '-w', 'summer']).output).toBe('facts/old.md:9:summer\n');
  expect(memory.rg(['nothing']).output).toBe('');
  expect(() => memory.rg(['tomato', '../USER.md'])).toThrow('facts/ only');
  expect(() => parseRgArgs(['--pre', 'sh', 'x'])).toThrow(RgUsageError);
});

test('edit changes USER and MEMORY.md only, and USER.md stays within 4,000 characters', () => {
  const { memory, dir } = memoryAt('2026-12-02');
  memory.edit('MEMORY.md', '', '- 忘れないで: 12/05 は歯医者');
  expect(readFileSync(join(dir, 'MEMORY.md'), 'utf8')).toMatch(/- 忘れないで: 12\/05 は歯医者\n$/);
  memory.edit('MEMORY.md', '12/05', '12/06');
  expect(memory.read('MEMORY.md')).toContain('12/06 は歯医者');
  expect(() => memory.edit('AGENTS.md', '', 'x')).toThrow('only USER.md');
  expect(() => memory.edit('SOUL.md', '', 'x')).toThrow('only USER.md');
  expect(() => memory.edit('MEMORY.md', 'no such words', 'x')).toThrow('not found');
  expect(() => memory.edit('USER.md', '', 'あ'.repeat(4_000))).toThrow('at most 4000');
  expect(existsSync(join(dir, '.lock'))).toBe(false);
});

test('a lock left by a stopped process is taken over', () => {
  const { memory, dir } = memoryAt('2026-12-02');
  mkdirSync(join(dir, '.lock'));
  const old = new Date(Date.now() - 60_000);
  utimesSync(join(dir, '.lock'), old, old);
  expect(memory.log({ kind: 'message', speaker: 'owner', text: 'a' })).toBe('log/2026-12-02.jsonl#L1');
  expect(existsSync(join(dir, '.lock'))).toBe(false);
});

test('read numbers lines and stays inside the memory', () => {
  const { memory } = memoryAt('2026-12-02');
  const at = memory.log({ kind: 'message', speaker: 'owner', text: 'トマトに水' });
  expect(at).toBe('log/2026-12-02.jsonl#L1');
  expect(memory.read('log/2026-12-02.jsonl')).toMatch(/^1\t\{"at":.*"text":"トマトに水"\}$/);
  expect(memory.read('USER.md', 1, 1)).toBe('1\t# USER');
  expect(() => memory.read('SOUL.md')).toThrow('no such file');
  expect(() => memory.read('../etc/passwd')).toThrow('no such file');
  expect(() => memory.read('.git/config')).toThrow('no such file');
});

test('a night grades used facts Good, overwrites corrected ones as Again and adds new facts', () => {
  const { memory, dir } = memoryAt('2026-12-02', true);
  memory.write('facts/cat.md', fact('cat.md', '猫の名前はモチ', 4, '2026-11-28'));
  memory.write('facts/car.md', fact('car.md', '車は白', 4, '2026-11-28'));
  memory.write('facts/idle.md', fact('idle.md', '昔の話', 4, '2026-11-28'));
  const result = applyNight(memory, {
    used: ['cat.md'],
    overwrite: [{ name: 'car.md', text: '車は青に変えた', source: ['log/2026-12-02.jsonl#L3'] }],
    add: [
      { text: '12/05 は歯医者', source: ['log/2026-12-02.jsonl#L5'], keep: true },
      { text: 'トマトに毎朝水をやる', about: ['garden'], source: ['log/2026-12-02.jsonl#L7'] },
    ],
    memory: '# MEMORY\n\n- 歯医者は 12/05\n',
  });
  expect(result).toEqual({ graded: 2, overwritten: 1, added: ['2026-12-02-001.md', '2026-12-02-002.md'] });

  const byName = new Map(memory.facts().map((f) => [f.name, f]));
  expect(byName.get('cat.md')?.s).toBeGreaterThan(4);
  expect(byName.get('car.md')).toMatchObject({ text: '車は青に変えた', lastUsed: '2026-12-02' });
  expect(byName.get('car.md')?.s).toBeLessThan(4);
  expect(byName.get('car.md')?.source).toEqual(['log/2026-11-01.jsonl#L1', 'log/2026-12-02.jsonl#L3']);
  expect(byName.get('idle.md')).toMatchObject({ s: 4, lastUsed: '2026-11-28' });
  expect(byName.get('2026-12-02-001.md')?.s).toBeGreaterThan(byName.get('2026-12-02-002.md')?.s ?? 0);
  expect(readFileSync(join(dir, 'MEMORY.md'), 'utf8')).toBe('# MEMORY\n\n- 歯医者は 12/05\n');
});

test('a bad plan changes nothing', () => {
  const { memory } = memoryAt('2026-12-02');
  memory.write('facts/cat.md', fact('cat.md', '猫の名前はモチ', 4, '2026-11-28'));
  expect(() => applyNight(memory, { used: ['cat.md', 'missing.md'] })).toThrow('no such fact');
  expect(() => applyNight(memory, { user: 'あ'.repeat(4_001) })).toThrow('at most 4000');
  const add = { text: 'x', source: ['log/2026-12-02.jsonl#L1'] };
  expect(() =>
    applyNight(memory, {
      add: [
        { ...add, name: 'a.md' },
        { ...add, name: 'a.md' },
      ],
    }),
  ).toThrow('a.md');
  expect(() => applyNight(memory, { add: [add, { ...add, about: ['a, b'] }] })).toThrow('not a tag');
  expect(() =>
    applyNight(memory, {
      overwrite: [
        { name: 'cat.md', text: 'a' },
        { name: 'cat.md', text: 'b' },
      ],
    }),
  ).toThrow('twice');
  expect(memory.facts().map((f) => f.name)).toEqual(['cat.md']);
  expect(memory.facts()[0]).toMatchObject({ s: 4, lastUsed: '2026-11-28' });
});
