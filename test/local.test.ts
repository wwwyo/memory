import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, expect, test } from 'vitest';
import { startHttp } from '../src/local/http.ts';
import { Memory } from '../src/memory/memory.ts';

const MAIN = join(import.meta.dirname, '../src/local/main.ts');
const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'memory-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'nested', 'memory');
}

/** One AI client mounting memory over stdio, the way a desktop client starts a local MCP server. */
async function stdioClient(dir: string, name: string): Promise<Client> {
  const client = new Client({ name, version: '0.0.0' });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [MAIN, '--dir', dir], stderr: 'pipe' }),
  );
  cleanups.push(() => client.close());
  return client;
}

function firstText(result: unknown): string {
  return (result as { content: { text: string }[] }).content[0]?.text ?? '';
}

const FACT = [
  '---',
  'kind: semantic',
  'date: 2026-12-01',
  'source: []',
  'S: 3.7',
  'D: 5',
  'last_used: 2026-12-01',
  '---',
  '猫の名前はモチ',
  '',
].join('\n');

test('two clients on the same machine share one memory over stdio', { timeout: 20_000 }, async () => {
  const dir = tempDir();
  const a = await stdioClient(dir, 'client-a');
  const b = await stdioClient(dir, 'client-b');
  expect((await a.listTools()).tools.map((t) => t.name).sort()).toEqual(['edit', 'read', 'rg']);
  expect((await a.listResources()).resources.map((r) => r.uri)).toEqual(['memory:///MEMORY.md']);
  expect(a.getInstructions()).toContain('memory:///MEMORY.md');

  await a.callTool({ name: 'edit', arguments: { file: 'MEMORY.md', old_string: '', new_string: '- 猫の名前はモチ' } });
  expect(firstText(await b.callTool({ name: 'read', arguments: { path: 'MEMORY.md' } }))).toContain('猫の名前はモチ');
  const resource = await b.readResource({ uri: 'memory:///MEMORY.md' });
  expect(resource.contents[0]).toMatchObject({ uri: 'memory:///MEMORY.md', mimeType: 'text/markdown' });
  expect((resource.contents[0] as { text: string }).text).toContain('- 猫の名前はモチ');
  expect(
    readdirSync(dir)
      .filter((name) => name.endsWith('.md'))
      .sort(),
  ).toEqual(['MEMORY.md']);

  // Facts come from dreaming; here one is put in place by hand.
  new Memory(dir).write('facts/cat.md', FACT);
  expect(firstText(await b.callTool({ name: 'rg', arguments: { args: ['モチ'] } }))).toBe(
    'facts/cat.md:9:猫の名前はモチ\n',
  );

  const refused = (await a.callTool({
    name: 'edit',
    arguments: { file: 'NOTES.md', old_string: '', new_string: 'x' },
  })) as {
    isError?: boolean;
  };
  expect(refused.isError).toBe(true);

  // Every call is in the raw log, and the edit is in the memory's Git history.
  const log = readFileSync(join(dir, 'log', `${new Memory(dir).today()}.jsonl`), 'utf8');
  expect(log).toContain('"tool":"rg"');
  expect(log).toContain('"files":["facts/cat.md"]');
  expect(log).toContain('"tool":"resource","args":{"uri":"memory:///MEMORY.md"},"files":["MEMORY.md"]');
  expect(execFileSync('git', ['log', '--format=%s'], { cwd: dir, encoding: 'utf8' })).toContain('edit MEMORY.md');

  // Windows has no owner/group/other bits, so only POSIX can check the exact modes.
  if (process.platform !== 'win32') {
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, 'MEMORY.md')).mode & 0o777).toBe(0o600);
    expect(statSync(join(dir, 'log', `${new Memory(dir).today()}.jsonl`)).mode & 0o777).toBe(0o600);
  }
});

test('clients that start memory on a new folder at the same moment all get it, with one history', async () => {
  // A client may load every always-in-context resource at once, each through its own process.
  for (let round = 0; round < 3; round++) {
    const dir = tempDir();
    const clients = await Promise.all([0, 1, 2, 3].map((n) => stdioClient(dir, `client-${n}`)));
    for (const client of clients) {
      const resource = await client.readResource({ uri: 'memory:///MEMORY.md' });
      expect((resource.contents[0] as { text: string }).text).toContain('# MEMORY');
    }
    expect(execFileSync('git', ['log', '--format=%s'], { cwd: dir, encoding: 'utf8' })).toBe(
      'memory: start the memory\n',
    );
  }
});

test('memory log appends conversation to the raw log, all or nothing', () => {
  const dir = tempDir();
  const run = (input: string) => spawnSync(process.execPath, [MAIN, 'log', '--dir', dir], { input, encoding: 'utf8' });
  const ok = run('{"speaker":"owner","text":"トマトに毎朝水をやる","client":"test"}\n');
  expect(ok.status).toBe(0);
  expect(ok.stdout).toMatch(/^log\/\d{4}-\d{2}-\d{2}\.jsonl#L1\n$/);

  const bad = run('{"speaker":"owner","text":"一行目"}\nnot json\n');
  expect(bad.status).toBe(1);
  const lines = readFileSync(join(dir, ok.stdout.trim().split('#')[0] as string), 'utf8')
    .trim()
    .split('\n');
  expect(lines).toHaveLength(1);
  expect(JSON.parse(lines[0] as string)).toMatchObject({
    kind: 'message',
    speaker: 'owner',
    text: 'トマトに毎朝水をやる',
  });
});

async function httpServer(token: string | undefined): Promise<{ server: Server; port: number }> {
  const server = await startHttp({ port: 0, token, memory: new Memory(tempDir(), { git: false }) });
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { server, port: (server.address() as AddressInfo).port };
}

const listTools = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });

function post(port: number, headers: Record<string, string>) {
  return fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: listTools,
  });
}

/** fetch never lets a caller set Host, so a rebinding attack is played with node:http. */
function statusWithHost(port: number, host: string): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path: '/mcp',
        method: 'POST',
        headers: { Host: host, Authorization: 'Bearer test-token' },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on('error', reject);
    req.end(listTools);
  });
}

test('local HTTP answers MCP on 127.0.0.1 with the token', async () => {
  const { port } = await httpServer('test-token');
  const res = await post(port, { Authorization: 'Bearer test-token' });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { result: { tools: { name: string }[] } };
  expect(body.result.tools.map((t) => t.name).sort()).toEqual(['edit', 'read', 'rg']);
});

test('local HTTP refuses a wrong token, a missing token, web pages and other host names', async () => {
  const { port } = await httpServer('test-token');
  expect((await post(port, { Authorization: 'Bearer nope' })).status).toBe(401);
  expect((await post(port, { Authorization: 'Bearer test-token', Origin: 'https://evil.example' })).status).toBe(403);
  expect(await statusWithHost(port, 'evil.example')).toBe(403);

  const open = await httpServer(undefined);
  expect((await post(open.port, { Authorization: 'Bearer anything' })).status).toBe(401);
});

test('local HTTP answers 413 to a body over the limit instead of dropping the connection', async () => {
  const { port } = await httpServer('test-token');
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
    body: 'x'.repeat(2 * 1024 * 1024),
  });
  expect(res.status).toBe(413);
});

test('memory dream begin --import --from dreams the documents of a file or folder, each until its text changes', () => {
  const dir = tempDir();
  const pages = join(dir, '..', 'pages');
  mkdirSync(pages, { recursive: true });
  writeFileSync(join(pages, 'me.md'), 'I like tea.\n');
  const run = (args: string[], input?: string) =>
    spawnSync(process.execPath, [MAIN, 'dream', ...args, '--dir', dir], { input, encoding: 'utf8' });
  const from = ['--import', 'wiki', '--from', pages];
  expect(JSON.parse(run(['status', ...from]).stdout)).toMatchObject({ documents_waiting: ['wiki/me.md'] });
  const begin = run(['begin', '--json', ...from]);
  expect(begin.status).toBe(0);
  const start = JSON.parse(begin.stdout);
  expect(start).toMatchObject({ import: 'wiki/me.md' });
  expect(start.material).toContain('## import:wiki/me.md\nI like tea.');
  const plan = { add: [{ text: 'The owner likes tea.', kind: 'semantic', source: ['import:wiki/me.md'] }] };
  expect(run(['apply', '--token', start.token], JSON.stringify(plan)).status).toBe(0);
  expect(existsSync(join(dir, 'import'))).toBe(false);
  expect(JSON.parse(run(['status', ...from]).stdout)).toMatchObject({ documents_waiting: [] });
  expect(run(['begin', ...from]).status).toBe(1);
  expect(run(['begin', '--import', 'wiki']).status).toBe(2);
  expect(run(['begin', '--from', pages]).status).toBe(2);
  expect(run(['apply', '--token', 'x', ...from]).status).toBe(2);
});
