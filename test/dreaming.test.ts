import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { loadConfig } from '../src/dreaming/config.ts';
import { modelDreamer, PLAN_SCHEMA } from '../src/dreaming/dreamer.ts';
import { claudeCode, local, type Model } from '../src/dreaming/model.ts';
import { daysToDream, runNights } from '../src/dreaming/run.ts';
import { cronLine, launchdLabel, launchdPlist } from '../src/local/schedule.ts';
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
  expect(loadConfig(dir).dreaming).toEqual({ at: '03:00', model: { kind: 'claude-code' } });

  writeFileSync(
    join(dir, 'config.json'),
    JSON.stringify({ dreaming: { at: '04:30', model: { kind: 'claude-code', model: 'sonnet' } } }),
  );
  expect(loadConfig(dir).dreaming).toEqual({ at: '04:30', model: { kind: 'claude-code', model: 'sonnet' } });

  writeFileSync(
    join(dir, 'config.json'),
    JSON.stringify({ dreaming: { model: { kind: 'local', url: 'http://127.0.0.1:8080/v1', model: 'm' } } }),
  );
  expect(loadConfig(dir).dreaming.model).toEqual({ kind: 'local', url: 'http://127.0.0.1:8080/v1', model: 'm' });

  for (const bad of [
    { dreaming: { at: '25:00' } },
    { dreaming: { at: '3:00' } },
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
  expect(JSON.parse(readFileSync(join(dir, 'night.json'), 'utf8'))).toEqual({ through: '2026-12-02' });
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

test('schedule: a launchd agent and a cron line at the configured time', () => {
  const job = {
    node: '/usr/local/bin/node',
    main: '/opt/seahorse/src/local/main.ts',
    dir: '/Users/me/.seahorse',
    at: '03:05',
    path: '/usr/local/bin:/usr/bin:/bin',
    logFile: '/Users/me/Library/Logs/x.log',
  };
  const plist = launchdPlist(job);
  expect(plist).toContain(`<string>${launchdLabel(job.dir)}</string>`);
  expect(plist).toContain('<key>Hour</key>\n    <integer>3</integer>');
  expect(plist).toContain('<key>Minute</key>\n    <integer>5</integer>');
  expect(plist).toContain(
    '<string>/opt/seahorse/src/local/main.ts</string>\n    <string>night</string>\n    <string>--dir</string>\n    <string>/Users/me/.seahorse</string>',
  );
  expect(launchdLabel('/a')).not.toBe(launchdLabel('/b'));
  expect(cronLine({ ...job, dir: "/home/o'neil/my mem" })).toBe(
    "5 3 * * * PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node /opt/seahorse/src/local/main.ts night --dir '/home/o'\\''neil/my mem' >> /Users/me/Library/Logs/x.log 2>&1",
  );
  expect(() => cronLine({ ...job, dir: '/home/me/100% mem' })).toThrow('cannot write a cron line');
  expect(() => cronLine({ ...job, dir: 'C:\\mem' })).toThrow('cannot write a cron line');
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
  const bad = spawnSync(process.execPath, [MAIN, 'night', '--dir', dir], { encoding: 'utf8' });
  expect(bad.status).toBe(1);
  expect(bad.stderr).toContain('config.json');
});
