import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { applyNight } from '../src/dreaming/night.ts';
import { Plan } from '../src/dreaming/plan.ts';
import { formatFact, parseFact } from '../src/memory/fact.ts';
import { AGAIN, EASY, GOOD, initial, retrievability, review } from '../src/memory/fsrs.ts';
import { Memory, noteLength } from '../src/memory/memory.ts';
import { parseRgArgs, RgUsageError } from '../src/memory/rg.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** A memory folder with a clock the test moves by hand. */
function memoryAt(day: string, git = false) {
  const dir = mkdtempSync(join(tmpdir(), 'memory-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const clock = { now: new Date(`${day}T12:00:00`) };
  return { memory: new Memory(dir, { now: () => clock.now, git }), clock, dir };
}

const fact = (name: string, text: string, s: number, lastUsed: string) =>
  formatFact({
    name,
    kind: 'semantic',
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
  expect(parsed).toMatchObject({ kind: 'semantic', source: ['log/2026-11-01.jsonl#L1'], lastUsed: '2026-11-02' });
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
  expect(() => memory.rg(['tomato', '../MEMORY.md'])).toThrow('facts/ and log/ only');
  expect(() => parseRgArgs(['--pre', 'sh', 'x'])).toThrow(RgUsageError);
});

test('rg also searches what was said in the raw log, after the facts, and the path says which is which', () => {
  const { memory, clock } = memoryAt('2026-12-01');
  memory.write('facts/fresh.md', fact('fresh.md', 'tomato: every morning', 3, '2026-12-01'));
  memory.log({ kind: 'message', speaker: 'owner', text: 'I bought a tomato plant' });
  clock.now = new Date('2026-12-02T12:00:00');
  memory.log({ kind: 'session', client: 'test' });
  memory.log({ kind: 'tool', tool: 'rg', args: ['tomato'], files: ['facts/fresh.md'] });
  memory.log({ kind: 'message', speaker: 'owner', text: 'トマトは tomato' });
  memory.log({ kind: 'message', speaker: 'assistant', text: 'ok' });

  const found = memory.rg(['tomato']);
  // Facts first, then the raw log newest day first; tool calls (the earlier search) are not searched.
  expect(found.files).toEqual(['facts/fresh.md', 'log/2026-12-02.jsonl', 'log/2026-12-01.jsonl']);
  const lines = found.output.trimEnd().split('\n');
  expect(lines[0]).toBe('facts/fresh.md:9:tomato: every morning');
  expect(lines[1]).toMatch(/^log\/2026-12-02\.jsonl:3:\{.*"text":"トマトは tomato"\}$/);
  expect(lines[2]).toMatch(/^log\/2026-12-01\.jsonl:1:\{.*"text":"I bought a tomato plant"\}$/);
  expect(lines).toHaveLength(3);

  // Paths and globs choose facts or the raw log; context shows only what was said.
  expect(memory.rg(['-l', 'tomato', 'log']).files).toEqual(['log/2026-12-02.jsonl', 'log/2026-12-01.jsonl']);
  expect(memory.rg(['-l', 'tomato', '-g', '*.md']).files).toEqual(['facts/fresh.md']);
  expect(memory.rg(['-c', 'tomato', 'log/2026-12-02.jsonl']).output).toBe('log/2026-12-02.jsonl:1\n');
  const context = memory.rg(['-B1', '-A1', 'トマト', 'log/2026-12-02.jsonl']).output.trimEnd().split('\n');
  expect(context.map((line) => line.slice(0, 'log/2026-12-02.jsonl:3:'.length))).toEqual([
    'log/2026-12-02.jsonl:3:',
    'log/2026-12-02.jsonl-4-',
  ]);
  expect(() => memory.rg(['tomato', 'log/2026-12-02.json'])).toThrow('facts/ and log/ only');
});

test('edit changes MEMORY.md only, and MEMORY.md stays within 8,000 characters', () => {
  const { memory, dir } = memoryAt('2026-12-02');
  memory.edit('MEMORY.md', '', '- 忘れないで: 12/05 は歯医者');
  expect(readFileSync(join(dir, 'MEMORY.md'), 'utf8')).toMatch(/- 忘れないで: 12\/05 は歯医者\n$/);
  memory.edit('MEMORY.md', '12/05', '12/06');
  expect(memory.read('MEMORY.md')).toContain('12/06 は歯医者');
  expect(() => memory.edit('NOTES.md', '', 'x')).toThrow('only MEMORY.md');
  expect(() => memory.edit('USER.md', '', 'x')).toThrow('only MEMORY.md');
  expect(() => memory.edit('MEMORY.md', 'no such words', 'x')).toThrow('not found');
  expect(() => memory.edit('MEMORY.md', '', 'あ'.repeat(8_000))).toThrow('at most 8000');
  // A note already too long can still be shortened.
  memory.write('MEMORY.md', `# MEMORY\n\n- old\n${'あ'.repeat(9_000)}\n`);
  expect(() => memory.edit('MEMORY.md', '', '- new')).toThrow('at most 8000');
  memory.edit('MEMORY.md', '- old\n', '');
  expect(memory.note('MEMORY.md')).not.toContain('- old');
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
  expect(memory.read('MEMORY.md', 1, 1)).toBe('1\t# MEMORY');
  expect(() => memory.read('USER.md')).toThrow('no such file');
  expect(() => memory.read('NOTES.md')).toThrow('no such file');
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
      { text: '12/05 は歯医者', kind: 'episodic', source: ['log/2026-12-02.jsonl#L5'], keep: true },
      { text: 'トマトに毎朝水をやる', kind: 'procedural', source: ['log/2026-12-02.jsonl#L7'] },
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
  expect(byName.get('car.md')?.kind).toBe('semantic');
  expect(byName.get('2026-12-02-001.md')?.kind).toBe('episodic');
  expect(byName.get('2026-12-02-002.md')?.kind).toBe('procedural');
  expect(byName.get('2026-12-02-001.md')?.s).toBeGreaterThan(byName.get('2026-12-02-002.md')?.s ?? 0);
  expect(readFileSync(join(dir, 'MEMORY.md'), 'utf8')).toBe('# MEMORY\n\n- 歯医者は 12/05\n');
});

test('a bad plan changes nothing', () => {
  const { memory } = memoryAt('2026-12-02');
  memory.write('facts/cat.md', fact('cat.md', '猫の名前はモチ', 4, '2026-11-28'));
  expect(() => applyNight(memory, { used: ['cat.md', 'missing.md'] })).toThrow('no such fact');
  expect(() => applyNight(memory, { memory: 'あ'.repeat(8_001) })).toThrow('at most 8000');
  const add = { text: 'x', kind: 'semantic' as const, source: ['log/2026-12-02.jsonl#L1'] };
  expect(() =>
    applyNight(memory, {
      add: [
        { ...add, name: 'a.md' },
        { ...add, name: 'a.md' },
      ],
    }),
  ).toThrow('a.md');
  expect(() => applyNight(memory, { add: [add, { ...add, source: ['a, b'] }] })).toThrow('not a source');
  // Only the three kinds: "self" and the like refuse the whole plan.
  expect(() => applyNight(memory, { add: [add, { ...add, kind: 'self' as 'semantic' }] })).toThrow('not a kind');
  expect(() =>
    applyNight(memory, { overwrite: [{ name: 'cat.md', text: 'a', kind: 'person' as 'semantic' }] }),
  ).toThrow('not a kind');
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

test('a folder from an earlier version has its USER.md moved into MEMORY.md, once, with Git keeping the old file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'memory-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  new Memory(dir, { git: true }).edit('MEMORY.md', '', '- 歯医者は 12/05');
  writeFileSync(join(dir, 'USER.md'), '# USER\n\nSister: Aya.\n');
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'add', 'USER.md'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'old USER.md'], { cwd: dir });

  const memory = new Memory(dir, { git: true });
  expect(existsSync(join(dir, 'USER.md'))).toBe(false);
  expect(memory.note('MEMORY.md')).toMatch(
    /- 歯医者は 12\/05\n\n## About the owner \(from USER.md\)\n\nSister: Aya.\n$/,
  );
  expect(execFileSync('git', ['show', 'HEAD~1:USER.md'], { cwd: dir, encoding: 'utf8' })).toBe(
    '# USER\n\nSister: Aya.\n',
  );
  expect(execFileSync('git', ['log', '-1', '--format=%s'], { cwd: dir, encoding: 'utf8' })).toBe(
    'memory: move USER.md into MEMORY.md\n',
  );
  const after = memory.note('MEMORY.md');
  new Memory(dir, { git: true });
  expect(readFileSync(join(dir, 'MEMORY.md'), 'utf8')).toBe(after);
});

test('a USER.md never written to goes without adding anything to MEMORY.md', () => {
  const dir = mkdtempSync(join(tmpdir(), 'memory-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const starter = new Memory(dir, { git: false }).note('MEMORY.md');
  writeFileSync(
    join(dir, 'USER.md'),
    '# USER\n\nWhat an AI should always know about the owner. Rewritten when the memory dreams.\n',
  );
  new Memory(dir, { git: false });
  expect(existsSync(join(dir, 'USER.md'))).toBe(false);
  expect(readFileSync(join(dir, 'MEMORY.md'), 'utf8')).toBe(starter);
});

test('moving USER.md keeps a file Git never had, and a second run after a stop half way adds nothing twice', () => {
  const dir = mkdtempSync(join(tmpdir(), 'memory-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  new Memory(dir, { git: true });
  writeFileSync(join(dir, 'USER.md'), '# USER\n\nSister: Aya.\n');
  const memory = new Memory(dir, { git: true });
  expect(execFileSync('git', ['show', 'HEAD~1:USER.md'], { cwd: dir, encoding: 'utf8' })).toBe(
    '# USER\n\nSister: Aya.\n',
  );

  // As if a start had written MEMORY.md and then stopped before removing USER.md.
  const moved = memory.note('MEMORY.md');
  writeFileSync(join(dir, 'USER.md'), '# USER\n\nSister: Aya.\n');
  new Memory(dir, { git: true });
  expect(readFileSync(join(dir, 'MEMORY.md'), 'utf8')).toBe(moved);
  expect(existsSync(join(dir, 'USER.md'))).toBe(false);
});

test('a plan and an edit count the limit the same way, without the final line break', () => {
  const { memory } = memoryAt('2026-12-02');
  expect(Plan.safeParse({ memory: 'あ'.repeat(8_000) }).success).toBe(true);
  expect(Plan.safeParse({ memory: `${'あ'.repeat(8_000)}\n` }).success).toBe(true);
  expect(Plan.safeParse({ memory: 'あ'.repeat(8_001) }).success).toBe(false);
  expect(Plan.safeParse({ user: 'x' }).success).toBe(false);
  applyNight(memory, { memory: 'あ'.repeat(8_000) });
  expect(noteLength(memory.note('MEMORY.md'))).toBe(8_000);
});

test('facts from before kinds lose their about tags and become semantic on start; names stay findable; Git keeps them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'memory-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  new Memory(dir, { git: true });
  const old = [
    '---',
    'about: [owner, garden]',
    'date: 2026-12-01',
    'source: [log/2026-12-01.jsonl#L1]',
    'S: 3.7145',
    'D: 5',
    'last_used: 2026-12-01',
    '---',
    'トマトに毎朝水をやる',
    '',
  ].join('\n');
  const current = '---\ndate: 2026-12-01\nkind: procedural\nsource: []\n---\n朝は珈琲\n';
  writeFileSync(join(dir, 'facts/tomatoes.md'), old);
  writeFileSync(join(dir, 'facts/self.md'), '---\nkind: self\ndate: 2026-12-01\n---\n名前は唯登\n');
  writeFileSync(join(dir, 'facts/aya.md'), '---\nabout: [Aya]\ndate: 2026-12-01\n---\nSister: aya.\n');
  writeFileSync(join(dir, 'facts/coffee.md'), current);
  writeFileSync(join(dir, 'facts/plain.md'), 'ただのメモ\n');

  const memory = new Memory(dir, { git: true });
  // A name the tags held and the text does not mention moves into the text, where rg finds it.
  expect(readFileSync(join(dir, 'facts/tomatoes.md'), 'utf8')).toBe(
    `${old.replace('about: [owner, garden]', 'kind: semantic')}\nAbout: owner, garden\n`,
  );
  // A name the text already mentions is not repeated.
  expect(readFileSync(join(dir, 'facts/aya.md'), 'utf8')).toBe(
    '---\nkind: semantic\ndate: 2026-12-01\n---\nSister: aya.\n',
  );
  // "self" is not a kind: facts about the owner are semantic.
  expect(readFileSync(join(dir, 'facts/self.md'), 'utf8')).toBe(
    '---\nkind: semantic\ndate: 2026-12-01\n---\n名前は唯登\n',
  );
  // A fact already with a kind and no tags, and one written with no head, are left as they are.
  expect(readFileSync(join(dir, 'facts/coffee.md'), 'utf8')).toBe(current);
  expect(readFileSync(join(dir, 'facts/plain.md'), 'utf8')).toBe('ただのメモ\n');
  expect(memory.facts().map((f) => [f.name, f.kind])).toEqual(
    expect.arrayContaining([
      ['tomatoes.md', 'semantic'],
      ['coffee.md', 'procedural'],
      ['plain.md', 'semantic'],
    ]),
  );
  expect(execFileSync('git', ['show', 'HEAD~1:facts/tomatoes.md'], { cwd: dir, encoding: 'utf8' })).toBe(old);
  expect(execFileSync('git', ['log', '-1', '--format=%s'], { cwd: dir, encoding: 'utf8' })).toBe(
    'memory: give every fact a kind and drop about tags\n',
  );

  // Nothing is left to change, so a second start writes and commits nothing.
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' });
  new Memory(dir, { git: true });
  expect(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' })).toBe(head);
});

test('facts from before kinds are left as they were when Git cannot start the history', () => {
  const dir = mkdtempSync(join(tmpdir(), 'memory-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'facts'));
  const old = '---\nabout: [Aya]\ndate: 2026-12-01\n---\nHer birthday is June 2.\n';
  writeFileSync(join(dir, 'facts/aya.md'), old);
  writeFileSync(join(dir, 'blocked'), '');
  // git itself runs, but git init cannot make its folder under a plain file.
  const before = process.env.GIT_DIR;
  process.env.GIT_DIR = join(dir, 'blocked', 'git');
  try {
    new Memory(dir, { git: true });
  } finally {
    if (before === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = before;
  }
  expect(readFileSync(join(dir, 'facts/aya.md'), 'utf8')).toBe(old);
});

test('the plan takes only the three kinds, and no about tags', () => {
  const add = { text: 'x', source: ['log/2026-12-02.jsonl#L1'] };
  for (const kind of ['semantic', 'episodic', 'procedural']) {
    expect(Plan.safeParse({ add: [{ ...add, kind }] }).success).toBe(true);
  }
  expect(Plan.safeParse({ add: [{ ...add, kind: 'self' }] }).success).toBe(false);
  expect(Plan.safeParse({ add: [add] }).success).toBe(false);
  expect(Plan.safeParse({ add: [{ ...add, kind: 'semantic', about: ['owner'] }] }).success).toBe(false);
  expect(Plan.safeParse({ overwrite: [{ name: 'a.md', text: 'x', kind: 'person' }] }).success).toBe(false);
});
