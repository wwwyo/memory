// The Claude Code plugin in integrations/claude-code: its manifests, its bundled server and its hooks.
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, expect, test } from 'vitest';
import { Memory } from '../src/memory/memory.ts';

const ROOT = join(import.meta.dirname, '..');
const PLUGIN = join(ROOT, 'integrations/claude-code');
const SERVER = join(PLUGIN, 'server/memory.mjs');
const HOOK = join(PLUGIN, 'hooks/hook.mjs');

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'memory-plugin-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

function hook(event: string, input: unknown, env: Record<string, string>) {
  const clean = { ...process.env };
  delete clean.MEMORY_DREAMING;
  return spawnSync(process.execPath, [HOOK, event], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    env: { ...clean, MEMORY_DREAM: 'off', ...env },
  });
}

function logOf(dir: string): string {
  const memory = new Memory(dir, { git: false });
  return readFileSync(join(dir, 'log', `${memory.today()}.jsonl`), 'utf8');
}

test('manifests: the marketplace lists the plugin, and the plugin runs its own bundled server and hooks', () => {
  const marketplace = json(join(ROOT, '.claude-plugin/marketplace.json'));
  const plugin = json(join(PLUGIN, '.claude-plugin/plugin.json'));
  expect(marketplace.plugins).toEqual([
    expect.objectContaining({ name: plugin.name, source: './integrations/claude-code' }),
  ]);
  expect(plugin.name).toBe('memory');
  expect(json(join(PLUGIN, '.mcp.json')).mcpServers.memory).toEqual({
    command: 'node',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the placeholder Claude Code expands, not a template
    args: ['${CLAUDE_PLUGIN_ROOT}/server/memory.mjs'],
  });
  const hooks = json(join(PLUGIN, 'hooks/hooks.json')).hooks;
  expect(Object.keys(hooks)).toEqual(['SessionStart', 'UserPromptSubmit', 'Stop']);
  // The dream skill dreams through the bundled server's CLI, the one command it may run without asking.
  const skill = readFileSync(join(PLUGIN, 'skills/dream/SKILL.md'), 'utf8');
  expect(skill).toMatch(/^---\nname: dream\n/);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the placeholder Claude Code expands, not a template
  expect(skill).toContain('allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/server/memory.mjs" dream *)');
  expect(skill).not.toContain('mcp__');
  // Nothing in the plugin reaches outside its own folder: it is copied on its own when installed.
  expect(JSON.stringify(hooks)).not.toContain('..');
  // The bundle carries the licenses of what it bundles.
  expect(readFileSync(join(PLUGIN, 'server/THIRD-PARTY-NOTICES.md'), 'utf8')).toContain('## ajv ');
});

test('hooks: a hook reached through a link still runs', () => {
  const dir = tempDir();
  const link = join(tempDir(), 'plugin');
  symlinkSync(PLUGIN, link);
  const result = spawnSync(process.execPath, [join(link, 'hooks/hook.mjs'), 'prompt'], {
    input: JSON.stringify({ prompt: 'through a link' }),
    encoding: 'utf8',
    env: { ...process.env, MEMORY_DIR: dir, MEMORY_DREAM: 'off', MEMORY_DREAMING: '' },
  });
  expect(result.status).toBe(0);
  expect(logOf(dir)).toContain('through a link');
});

test('the bundled server is a whole memory: MCP over stdio and the CLI', async () => {
  const dir = tempDir();
  const client = new Client({ name: 'plugin-test', version: '0.0.0' });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [SERVER, '--dir', dir], stderr: 'pipe' }),
  );
  cleanups.push(() => client.close());
  expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual(['edit', 'read', 'rg']);
  const status = spawnSync(process.execPath, [SERVER, 'dream', 'status', '--dir', dir], { encoding: 'utf8' });
  expect(JSON.parse(status.stdout)).toMatchObject({ days_waiting: [], running: false });
});

test('hooks: the owner and the reply go into the raw log, from the input or the transcript', () => {
  const dir = tempDir();
  const env = { MEMORY_DIR: dir };
  expect(hook('prompt', { session_id: 's1', prompt: 'トマトに毎朝水をやる' }, env).status).toBe(0);
  expect(hook('stop', { session_id: 's1', last_assistant_message: 'わかりました' }, env).status).toBe(0);

  const transcript = join(dir, '..', `${Date.now()}-transcript.jsonl`);
  cleanups.push(() => rmSync(transcript, { force: true }));
  writeFileSync(
    transcript,
    [
      { type: 'user', message: { content: 'old question' } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'old answer' }] } },
      { type: 'user', message: { content: 'new question' } },
      { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'rg' }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', content: 'facts/a.md:1:x' }] } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'new answer' }] } },
    ]
      .map((line) => JSON.stringify(line))
      .join('\n'),
  );
  expect(hook('stop', { session_id: 's2', transcript_path: transcript }, env).status).toBe(0);
  // Nothing to log is not an error.
  expect(hook('prompt', {}, env).status).toBe(0);

  const lines = logOf(dir)
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  expect(lines.map(({ speaker, text, client, conversation }) => ({ speaker, text, client, conversation }))).toEqual([
    { speaker: 'owner', text: 'トマトに毎朝水をやる', client: 'claude-code', conversation: 's1' },
    { speaker: 'assistant', text: 'わかりました', client: 'claude-code', conversation: 's1' },
    { speaker: 'assistant', text: 'new answer', client: 'claude-code', conversation: 's2' },
  ]);
});

test('hooks: with MEMORY_LOG=off the client keeps the conversation itself, and the hooks write none of it', () => {
  const dir = tempDir();
  const env = { MEMORY_DIR: dir, MEMORY_LOG: 'off' };
  expect(hook('prompt', { session_id: 's1', prompt: 'トマトに毎朝水をやる' }, env).status).toBe(0);
  expect(hook('stop', { session_id: 's1', last_assistant_message: 'わかりました' }, env).status).toBe(0);
  expect(existsSync(join(dir, 'log'))).toBe(false);
});

test('hooks: a session starts with MEMORY.md in context', () => {
  const dir = tempDir();
  new Memory(dir, { git: false }).edit('MEMORY.md', '', '- 猫の名前はモチ');
  const result = hook('session-start', { session_id: 's1', source: 'startup' }, { MEMORY_DIR: dir });
  expect(result.status).toBe(0);
  const context = JSON.parse(result.stdout).hookSpecificOutput;
  expect(context.hookEventName).toBe('SessionStart');
  expect(context.additionalContext).toContain('### MEMORY.md');
  expect(context.additionalContext).not.toContain('USER.md');
  expect(context.additionalContext).toContain('- 猫の名前はモチ');
});

test('hooks: when dreaming is due, a session start dreams every waiting day in the background', {
  timeout: 20_000,
}, async () => {
  const root = tempDir();
  const dir = join(root, 'memory');
  mkdirSync(dir);
  // Two days of raw log long past, and enough sessions since.
  for (const [day, text] of [
    ['2020-01-01', 'I like tea'],
    ['2020-01-02', 'My cat is Mochi'],
  ] as const) {
    const old = new Memory(dir, { git: false, now: () => new Date(`${day}T09:00:00`) });
    old.log({ kind: 'message', speaker: 'owner', text });
    for (let i = 0; i < 3; i++) old.log({ kind: 'session', client: 'test' });
  }

  // A stand-in for Claude Code headless: it records how it was run and answers with a plan for the day on stdin.
  // Its first plan for the second day cites a line that is not there, so the memory refuses it once.
  const calls = join(root, 'calls.jsonl');
  const fake = join(root, 'claude');
  writeFileSync(
    fake,
    `#!${process.execPath}
const fs = require('node:fs');
const input = fs.readFileSync(0, 'utf8');
const day = /# Day: (\\S+)/.exec(input)[1];
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args: process.argv.slice(2), input, dreaming: process.env.MEMORY_DREAMING ?? null, apiKey: process.env.ANTHROPIC_API_KEY ?? null }) + '\\n');
const line = day === '2020-01-02' && !input.includes('was refused') ? 9 : 1;
const plan = { add: [{ text: 'from ' + day, kind: 'semantic', source: ['log/' + day + '.jsonl#L' + line] }] };
process.stdout.write(JSON.stringify({ type: 'result', is_error: false, structured_output: plan }));
`,
  );
  chmodSync(fake, 0o755);
  const env = { MEMORY_DIR: dir, MEMORY_CLAUDE: fake, MEMORY_DREAM: 'on', ANTHROPIC_API_KEY: 'not-a-real-key' };

  // Not due with more sessions asked for: nothing starts.
  expect(hook('session-start', {}, { ...env, MEMORY_DREAM_SESSIONS: '7' }).status).toBe(0);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(existsSync(calls)).toBe(false);

  expect(hook('session-start', {}, env).status).toBe(0);
  const dreamLog = join(root, 'memory-dream.log');
  const done = () => existsSync(dreamLog) && readFileSync(dreamLog, 'utf8').includes('dreamed 2020-01-02: 1 added');
  for (let i = 0; i < 100 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  expect(readFileSync(dreamLog, 'utf8')).toContain('dreamed 2020-01-01: 1 added');
  expect(done()).toBe(true);
  expect(json(join(dir, 'night.json')).through).toBe('2020-01-02');
  expect(readdirSync(join(dir, 'facts')).sort()).toEqual(['2020-01-01-001.md', '2020-01-02-001.md']);

  const runs = readFileSync(calls, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  // One run per day, and one more for the plan the memory refused, told why.
  expect(runs.map((run) => /# Day: (\S+)/.exec(run.input)?.[1])).toEqual(['2020-01-01', '2020-01-02', '2020-01-02']);
  expect(runs[2].input).toContain('was refused');
  for (const run of runs) {
    const flag = (name: string) => run.args[run.args.indexOf(name) + 1];
    expect(run.dreaming).toBe('1');
    expect(run.apiKey).toBeNull();
    expect(run.args[0]).toBe('-p');
    // No tools at all: the model only answers with a plan in the plan's schema.
    expect(flag('--tools')).toBe('');
    expect(flag('--setting-sources')).toBe('');
    expect(flag('--system-prompt')).toContain('You are dreaming');
    expect(JSON.parse(flag('--json-schema')).properties.add.type).toBe('array');
    expect(run.args).toContain('--strict-mcp-config');
    expect(run.args).not.toContain('--mcp-config');
    expect(run.args).toContain('--no-session-persistence');
  }

  // Inside that background dream, the hooks do nothing: it neither logs itself nor starts another dream.
  const inside = hook('prompt', { prompt: 'dream' }, { MEMORY_DIR: dir, MEMORY_DREAMING: '1' });
  expect(inside.status).toBe(0);
  const today = join(dir, 'log', `${new Memory(dir, { git: false }).today()}.jsonl`);
  expect(existsSync(today) ? readFileSync(today, 'utf8') : '').not.toContain('"text":"dream"');
});

test('hooks: a dream whose plan is refused twice is given up, and its day waits', () => {
  const root = tempDir();
  const dir = join(root, 'memory');
  mkdirSync(dir);
  new Memory(dir, { git: false, now: () => new Date('2020-01-01T09:00:00') }).log({
    kind: 'message',
    speaker: 'owner',
    text: 'I like tea',
  });
  const fake = join(root, 'claude');
  writeFileSync(
    fake,
    `#!${process.execPath}\nprocess.stdout.write(JSON.stringify({ is_error: false, structured_output: { add: [{ text: 'x', kind: 'semantic', source: ['log/1999-01-01.jsonl#L1'] }] } }));\n`,
  );
  chmodSync(fake, 0o755);
  const result = spawnSync(process.execPath, [HOOK, 'dream'], {
    encoding: 'utf8',
    env: { ...process.env, MEMORY_DIR: dir, MEMORY_CLAUDE: fake, MEMORY_DREAMING: '' },
  });
  expect(result.status).toBe(0);
  expect(result.stderr).toContain('1999-01-01');
  expect(existsSync(join(dir, 'night.json'))).toBe(false);
  expect(existsSync(join(dir, '.night'))).toBe(false);
  const status = spawnSync(process.execPath, [SERVER, 'dream', 'status', '--dir', dir], { encoding: 'utf8' });
  expect(JSON.parse(status.stdout)).toMatchObject({ days_waiting: ['2020-01-01'], running: false });
});

test('hooks: import dreams each file or folder page as a document, one at a time, and skips one dreamed before', () => {
  const root = tempDir();
  const dir = join(root, 'memory');
  mkdirSync(dir);
  const pages = join(root, 'pages');
  mkdirSync(join(pages, 'life'), { recursive: true });
  writeFileSync(join(pages, 'a.md'), 'I like tea.\n');
  writeFileSync(join(pages, 'life', 'b.md'), 'I walk every morning.\n');
  writeFileSync(join(pages, 'life', 'c.local.md'), 'Kept out by Git.\n');
  writeFileSync(join(pages, 'life', 'd.png'), 'not a page');
  mkdirSync(join(pages, 'life', '.hidden'));
  writeFileSync(join(pages, 'life', '.hidden', 'e.md'), 'Hidden.\n');
  writeFileSync(join(pages, '.gitignore'), '*.local.*\n');
  spawnSync('git', ['init', '-q'], { cwd: pages });
  const fake = join(root, 'claude');
  writeFileSync(
    fake,
    `#!${process.execPath}
const input = require('node:fs').readFileSync(0, 'utf8');
const name = /# Document: import:(\\S+)/.exec(input)[1];
process.stdout.write(JSON.stringify({ is_error: false, structured_output: { add: [{ text: 'from ' + name, kind: 'semantic', source: ['import:' + name] }] } }));
`,
  );
  chmodSync(fake, 0o755);
  const run = () =>
    spawnSync(process.execPath, [HOOK, 'import', 'notes', 'a.md', './life/'], {
      cwd: pages,
      encoding: 'utf8',
      env: { ...process.env, MEMORY_DIR: dir, MEMORY_CLAUDE: fake, MEMORY_DREAMING: '' },
    });
  const result = run();
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('dreamed import:notes/a.md: 1 added');
  expect(result.stdout).toContain('dreamed import:notes/life/b.md: 1 added');
  expect(result.stdout).not.toMatch(/c\.local|d\.png|e\.md/);
  expect(readdirSync(join(dir, 'facts')).sort()).toEqual(['notes-001.md', 'notes-002.md']);
  expect(existsSync(join(dir, 'import'))).toBe(false);
  expect(run().stdout).toContain('import:notes/a.md was dreamed before with this text, skipped');
  const missing = spawnSync(process.execPath, [HOOK, 'import', 'notes', 'none.md'], {
    cwd: pages,
    encoding: 'utf8',
    env: { ...process.env, MEMORY_DIR: dir, MEMORY_CLAUDE: fake, MEMORY_DREAMING: '' },
  });
  expect(missing.status).toBe(1);
});
