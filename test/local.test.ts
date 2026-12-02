import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, expect, test } from 'vitest';
import { startHttp } from '../src/local/http.ts';
import { openSqlite } from '../src/local/sqlite.ts';
import { storeWithClock } from './helpers.ts';

const MAIN = join(import.meta.dirname, '../src/local/main.ts');
const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function tempDb(): string {
  const dir = mkdtempSync(join(tmpdir(), 'seahorse-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'nested', 'memory.db');
}

/** One AI client mounting seahorse over stdio, the way a desktop client starts a local MCP server. */
async function stdioClient(db: string, name: string): Promise<Client> {
  const client = new Client({ name, version: '0.0.0' });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [MAIN, '--db', db], stderr: 'pipe' }),
  );
  cleanups.push(() => client.close());
  return client;
}

function firstText(result: unknown): string {
  return (result as { content: { text: string }[] }).content[0]?.text ?? 'null';
}

test('two clients on the same machine share one memory over stdio', { timeout: 20_000 }, async () => {
  const db = tempDb();
  const a = await stdioClient(db, 'client-a');
  const b = await stdioClient(db, 'client-b');

  expect((await a.listTools()).tools.map((t) => t.name).sort()).toEqual(['recall', 'remember']);
  await a.callTool({
    name: 'remember',
    arguments: { text: '猫の名前はモチ', speaker: 'owner', source: { kind: 'chat', client: 'client-a' }, lang: 'ja' },
  });

  const hits = JSON.parse(firstText(await b.callTool({ name: 'recall', arguments: { query: '猫の名前' } }))) as {
    content: string;
    sources: { source: { client: string } }[];
  }[];
  expect(hits[0]?.content).toBe('猫の名前はモチ');
  expect(hits[0]?.sources[0]?.source.client).toBe('client-a');

  // Windows has no owner/group/other bits, so only POSIX can check the exact modes.
  if (process.platform !== 'win32') {
    for (const file of [db, `${db}-wal`, `${db}-shm`]) expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(join(db, '..')).mode & 0o777).toBe(0o700);
  }
});

test('a failed transaction leaves nothing behind', () => {
  const sql = openSqlite(':memory:');
  sql.exec('CREATE TABLE t (x INTEGER)');
  expect(() =>
    sql.transaction(() => {
      sql.exec('INSERT INTO t VALUES (1)');
      throw new Error('boom');
    }),
  ).toThrow('boom');
  expect(sql.exec('SELECT * FROM t')).toEqual([]);
});

async function httpServer(token: string | undefined): Promise<{ server: Server; port: number }> {
  const { store } = storeWithClock();
  const server = await startHttp({ port: 0, token, store });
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
  expect(body.result.tools.map((t) => t.name).sort()).toEqual(['recall', 'remember']);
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
