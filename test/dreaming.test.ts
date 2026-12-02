import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, expect, test } from 'vitest';
import { loadConfig } from '../src/dreaming/config.ts';
import { modelDreamer, PLAN_SCHEMA } from '../src/dreaming/dreamer.ts';
import { claudeCode, local, type Model } from '../src/dreaming/model.ts';
import { daysToDream, dreamDue, runNights } from '../src/dreaming/run.ts';
import { parseFact } from '../src/memory/fact.ts';
import { Memory } from '../src/memory/memory.ts';

const MAIN = join(import.meta.dirname, '../src/local/main.ts');
const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'seahorse-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A memory whose clock the test sets, with a raw log already written for some days. */
function memoryWithLog(today: string, days: Record<string, string[]>) {
  const dir = tempDir();
  const clock = { now: new Date(`${today}T12:00:00`) };
  const memory = new Memory(dir, { now: () => clock.now, git: false });
  for (const [day, texts] of Object.entries(days)) {
    clock.now = new Date(`${day}T09:00:00`);
    for (const text of texts) memory.log({ kind: 'message', speaker: 'owner', text });
  }
  clock.now = new Date(`${today}T03:00:00`);
  return { dir, memory };
}

/** A model that answers from a script and remembers what it was asked. */
function scripted(answer: (input: string) => unknown) {
  const asked: string[] = [];
  const model: Model = {
    async ask({ input }) {
      asked.push(input);
      return answer(input);
    },
  };
  return { model, asked };
}

test('config: defaults without a file, and checks what the owner wrote', () => {
  const dir = tempDir();
  expect(loadConfig(dir).dreaming).toEqual({ after: { hours: 24, sessions: 5 }, model: { kind: 'claude-code' } });

  writeFileSync(
    join(dir, 'config.json'),
    JSON.stringify({ dreaming: { after: { sessions: 3 }, model: { kind: 'claude-code', model: 'sonnet' } } }),
  );
  expect(loadConfig(dir).dreaming).toEqual({
    after: { hours: 24, sessions: 3 },
    model: { kind: 'claude-code', model: 'sonnet' },
  });

  writeFileSync(
    join(dir, 'config.json'),
    JSON.stringify({ dreaming: { model: { kind: 'local', url: 'http://127.0.0.1:8080/v1', model: 'm' } } }),
  );
  expect(loadConfig(dir).dreaming.model).toEqual({ kind: 'local', url: 'http://127.0.0.1:8080/v1', model: 'm' });

  for (const bad of [
    { dreaming: { at: '03:00' } },
    { dreaming: { after: { hours: -1 } } },
    { dreaming: { after: { sessions: 1.5 } } },
    { dreaming: { model: { kind: 'local', url: 'https://models.example.com/v1', model: 'm' } } },
    { dreaming: { model: { kind: 'other' } } },
    { dreaming: { model: { kind: 'claude-code', apiKey: 'x' } } },
  ]) {
    writeFileSync(join(dir, 'config.json'), JSON.stringify(bad));
    expect(() => loadConfig(dir)).toThrow('config.json');
  }
  writeFileSync(join(dir, 'config.json'), '{');
  expect(() => loadConfig(dir)).toThrow('not JSON');
});

test('night: dreams each past day once, oldest first, and leaves today for tomorrow', async () => {
  const { dir, memory } = memoryWithLog('2026-12-03', {
    '2026-12-01': ['I water the tomatoes every morning'],
    '2026-12-02': ['actually I water them in the evening now', 'remember: my sister is Aya'],
    '2026-12-03': ['still today'],
  });
  expect(daysToDream(memory)).toEqual(['2026-12-01', '2026-12-02']);

  const { model, asked } = scripted((input) =>
    input.includes('# Day: 2026-12-01')
      ? {
          add: [
            {
              text: 'The owner waters the tomatoes every morning.',
              about: ['owner'],
              source: ['log/2026-12-01.jsonl#L1'],
            },
          ],
        }
      : {
          overwrite: [
            {
              name: '2026-12-01-001.md',
              text: 'The owner waters the tomatoes in the evening.',
              source: ['log/2026-12-02.jsonl#L1'],
            },
          ],
          add: [
            { text: "The owner's sister is Aya.", about: ['Aya'], source: ['log/2026-12-02.jsonl#L2'], keep: true },
          ],
          user: '# USER\n\nSister: Aya.',
        },
  );
  const done = await runNights(memory, modelDreamer(model));
  expect(done.map((d) => [d.day, d.added, d.overwritten])).toEqual([
    ['2026-12-01', ['2026-12-01-001.md'], 0],
    ['2026-12-02', ['2026-12-02-001.md'], 1],
  ]);
  // The model sees the day's log with the line references it must cite, and the facts as they stand.
  expect(asked[0]).toContain('log/2026-12-01.jsonl#L1\t');
  expect(asked[0]).toContain('owner: I water the tomatoes every morning');
  expect(asked[1]).toContain('The owner waters the tomatoes every morning.');
  expect(asked.join()).not.toContain('still today');

  const tomatoes = parseFact('2026-12-01-001.md', readFileSync(join(dir, 'facts/2026-12-01-001.md'), 'utf8'));
  expect(tomatoes).toMatchObject({
    date: '2026-12-01',
    lastUsed: '2026-12-02',
    text: 'The owner waters the tomatoes in the evening.',
    source: ['log/2026-12-01.jsonl#L1', 'log/2026-12-02.jsonl#L1'],
  });
  expect(readFileSync(join(dir, 'USER.md'), 'utf8')).toBe('# USER\n\nSister: Aya.\n');
  expect(JSON.parse(readFileSync(join(dir, 'night.json'), 'utf8'))).toMatchObject({ through: '2026-12-02' });
  expect(existsSync(join(dir, '.night'))).toBe(false);

  // Run again the same night: nothing left to dream, and the model is not asked.
  expect(await runNights(memory, modelDreamer(model))).toEqual([]);
  expect(asked).toHaveLength(2);
});

test('night: a plan that cites a line the day does not have changes nothing, and the day is tried again', async () => {
  const { dir, memory } = memoryWithLog('2026-12-03', { '2026-12-02': ['hello'] });
  for (const answer of [
    { add: [{ text: 'made up', source: ['log/2026-12-02.jsonl#L9'] }] },
    { add: [{ text: 'made up', source: ['log/2026-12-01.jsonl#L1'] }] },
    { add: [{ text: 'no source', source: [] }] },
    { delete: ['everything'] },
    'not an object',
  ]) {
    await expect(runNights(memory, modelDreamer(scripted(() => answer).model))).rejects.toThrow("the model's plan");
  }
  expect(readdirSync(join(dir, 'facts'))).toEqual([]);
  expect(existsSync(join(dir, 'night.json'))).toBe(false);
  expect(existsSync(join(dir, '.night'))).toBe(false);
  expect(daysToDream(memory)).toEqual(['2026-12-02']);
});

test('night: one run at a time', async () => {
  const { memory } = memoryWithLog('2026-12-03', { '2026-12-02': ['hello'] });
  let release = () => {};
  const slow: Model = { ask: () => new Promise((resolve) => (release = () => resolve({}))) };
  const first = runNights(memory, modelDreamer(slow));
  await new Promise((resolve) => setTimeout(resolve, 20));
  await expect(runNights(memory, modelDreamer(slow))).rejects.toThrow('already running');
  release();
  expect((await first).map((d) => d.day)).toEqual(['2026-12-02']);
});

test('Claude Code: headless, no tools, no settings, no API key, answer from structured output', async () => {
  const dir = tempDir();
  const seen = join(dir, 'seen.json');
  const fake = join(dir, 'claude');
  writeFileSync(
    fake,
    `#!${process.execPath}
const fs = require('node:fs');
const input = fs.readFileSync(0, 'utf8');
fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ args: process.argv.slice(2), input, cwd: process.cwd(),
  apiKey: process.env.ANTHROPIC_API_KEY ?? null, authToken: process.env.ANTHROPIC_AUTH_TOKEN ?? null }));
console.log(JSON.stringify({ type: 'result', is_error: false, result: '', structured_output: { used: ['a.md'] } }));
`,
  );
  chmodSync(fake, 0o755);
  process.env.ANTHROPIC_API_KEY = 'not-a-real-key';
  cleanups.push(() => {
    delete process.env.ANTHROPIC_API_KEY;
  });

  const answer = await claudeCode({ command: fake, model: 'sonnet' }).ask({
    instructions: 'judge',
    input: 'the day',
    schema: PLAN_SCHEMA,
  });
  expect(answer).toEqual({ used: ['a.md'] });
  const call = JSON.parse(readFileSync(seen, 'utf8'));
  expect(call.input).toBe('the day');
  expect(call.apiKey).toBeNull();
  expect(call.authToken).toBeNull();
  expect(call.cwd).not.toBe(process.cwd());
  const flag = (name: string) => call.args[call.args.indexOf(name) + 1];
  expect(call.args[0]).toBe('-p');
  expect(flag('--output-format')).toBe('json');
  expect(flag('--tools')).toBe('');
  expect(flag('--setting-sources')).toBe('');
  expect(flag('--system-prompt')).toBe('judge');
  expect(flag('--model')).toBe('sonnet');
  expect(JSON.parse(flag('--json-schema'))).toEqual(PLAN_SCHEMA);
  expect(call.args).toContain('--strict-mcp-config');
  expect(call.args).toContain('--no-session-persistence');

  // A failed run says why; a missing command says so.
  writeFileSync(
    fake,
    `#!${process.execPath}\nconsole.log(JSON.stringify({ is_error: true, result: 'Not logged in' }));process.exit(1);\n`,
  );
  await expect(claudeCode({ command: fake }).ask({ instructions: '', input: '', schema: {} })).rejects.toThrow(
    'Not logged in',
  );
  await expect(
    claudeCode({ command: join(dir, 'missing') }).ask({ instructions: '', input: '', schema: {} }),
  ).rejects.toThrow('could not start');
});

test('local model: OpenAI-compatible chat completions with the schema', async () => {
  const bodies: unknown[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      bodies.push({ url: req.url, ...JSON.parse(body) });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: '```json\n{"used":["b.md"]}\n```' } }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/`;

  expect(
    await local({ url, model: 'qwen' }).ask({ instructions: 'judge', input: 'the day', schema: PLAN_SCHEMA }),
  ).toEqual({
    used: ['b.md'],
  });
  expect(bodies[0]).toMatchObject({
    url: '/v1/chat/completions',
    model: 'qwen',
    messages: [
      { role: 'system', content: 'judge' },
      { role: 'user', content: 'the day' },
    ],
    response_format: { type: 'json_schema', json_schema: { schema: PLAN_SCHEMA } },
  });
});

test('due: 24 hours after the last dream, once 5 sessions have started since, and not while one runs', async () => {
  const { dir, memory } = memoryWithLog('2026-12-03', { '2026-12-01': ['hello'] });
  const clock = (at: string) => {
    (memory as { now: () => Date }).now = () => new Date(at);
  };
  const rule = { hours: 24, sessions: 5 };
  const sessions = (n: number, at: string) => {
    clock(at);
    for (let i = 0; i < n; i++) memory.log({ kind: 'session', client: 'test' });
  };
  // Before any dream, time counts from the first thing the memory recorded (2026-12-01 09:00).
  sessions(4, '2026-12-01T20:00:00');
  clock('2026-12-02T10:00:00');
  expect(dreamDue(memory, rule)).toBe(false); // 4 sessions
  sessions(1, '2026-12-02T08:00:00');
  clock('2026-12-02T08:30:00');
  expect(dreamDue(memory, rule)).toBe(false); // 5 sessions, but under 24 hours
  clock('2026-12-02T09:30:00');
  expect(dreamDue(memory, rule)).toBe(true);

  // While a dream runs, it is not due again.
  let release = () => {};
  const slow: Model = { ask: () => new Promise((resolve) => (release = () => resolve({}))) };
  const running = runNights(memory, modelDreamer(slow));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(dreamDue(memory, rule)).toBe(false);
  release();
  await running;
  expect(JSON.parse(readFileSync(join(dir, 'night.json'), 'utf8'))).toEqual({
    through: '2026-12-01',
    at: new Date('2026-12-02T09:30:00').toISOString(),
  });

  // After it, the count starts over from that dream.
  sessions(5, '2026-12-02T12:00:00');
  clock('2026-12-03T10:00:00');
  expect(dreamDue(memory, rule)).toBe(true);
  clock('2026-12-03T09:00:00');
  expect(dreamDue(memory, rule)).toBe(false); // under 24 hours since 2026-12-02 09:30
  clock('2026-12-03T10:00:00');
  expect(dreamDue(memory, { hours: 24, sessions: 11 })).toBe(false);
  // A due time with no past day left to dream is not due.
  clock('2026-12-02T23:00:00');
  expect(dreamDue(memory, { hours: 0, sessions: 0 })).toBe(false);
});

test('CLI: `seahorse night` runs the configured model', () => {
  const dir = tempDir();
  const memory = new Memory(dir, { git: false, now: () => new Date('2026-11-30T09:00:00') });
  memory.log({ kind: 'message', speaker: 'owner', text: 'I like tea' });
  const fake = join(dir, 'fake-claude');
  writeFileSync(
    fake,
    `#!${process.execPath}\nconsole.log(JSON.stringify({ structured_output: { add: [{ text: 'The owner likes tea.', source: ['log/2026-11-30.jsonl#L1'] }] } }));\n`,
  );
  chmodSync(fake, 0o755);
  writeFileSync(
    join(dir, 'config.json'),
    JSON.stringify({ dreaming: { model: { kind: 'claude-code', command: fake } } }),
  );

  const night = spawnSync(process.execPath, [MAIN, 'night', '--dir', dir], { encoding: 'utf8' });
  expect(night.stderr).toContain('dreamed 2026-11-30: 1 added');
  expect(night.status).toBe(0);
  expect(readFileSync(join(dir, 'facts/2026-11-30-001.md'), 'utf8')).toContain('The owner likes tea.');

  const again = spawnSync(process.execPath, [MAIN, 'night', '--dir', dir], { encoding: 'utf8' });
  expect(again.stderr).toContain('nothing to dream');

  writeFileSync(join(dir, 'config.json'), JSON.stringify({ dreaming: { at: 'midnight' } }));
  expect(spawnSync(process.execPath, [MAIN, 'night', '--if-due', '--dir', dir], { encoding: 'utf8' }).status).toBe(1);
  const bad = spawnSync(process.execPath, [MAIN, 'night', '--dir', dir], { encoding: 'utf8' });
  expect(bad.status).toBe(1);
  expect(bad.stderr).toContain('config.json');
});

test('CLI: a session that makes the night due starts it in the background', async () => {
  const root = tempDir();
  const dir = join(root, 'memory');
  const fake = join(root, 'fake-claude');
  writeFileSync(
    fake,
    `#!${process.execPath}\nconsole.log(JSON.stringify({ structured_output: { add: [{ text: 'The owner likes tea.', source: ['log/2020-01-01.jsonl#L1'] }] } }));\n`,
  );
  chmodSync(fake, 0o755);
  new Memory(dir, { git: false, now: () => new Date('2020-01-01T09:00:00') }).log({
    kind: 'message',
    speaker: 'owner',
    text: 'I like tea',
  });
  writeFileSync(
    join(dir, 'config.json'),
    JSON.stringify({ dreaming: { after: { hours: 0, sessions: 1 }, model: { kind: 'claude-code', command: fake } } }),
  );

  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [MAIN, '--dir', dir], stderr: 'pipe' }),
  );
  cleanups.push(() => client.close());

  const fact = join(dir, 'facts/2020-01-01-001.md');
  for (let i = 0; i < 100 && !existsSync(fact); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  expect(readFileSync(fact, 'utf8')).toContain('The owner likes tea.');
  const today = readdirSync(join(dir, 'log')).filter((name) => name !== '2020-01-01.jsonl');
  expect(readFileSync(join(dir, 'log', today[0] ?? ''), 'utf8')).toContain('"kind":"session","client":"test-client"');
  expect(readFileSync(join(root, 'memory-night.log'), 'utf8')).toContain('dreamed 2020-01-01: 1 added');
});
