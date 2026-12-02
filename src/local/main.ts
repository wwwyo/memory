#!/usr/bin/env node
// seahorse on your own machine: one process, one SQLite file, the same two MCP tools as anywhere else.
import { chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { buildServer } from '../mcp/server.ts';
import { SqlMemoryStore } from '../memory/sql-store.ts';
import { startHttp } from './http.ts';
import { DEFAULT_DIR, defaultDbPath, openSqlite } from './sqlite.ts';

const DEFAULT_PORT = 8791;

const USAGE = `Usage:
  seahorse [stdio] [--db <path>]             MCP over stdin/stdout (default)
  seahorse http [--port <n>] [--db <path>]   MCP over HTTP on 127.0.0.1 (needs SEAHORSE_TOKEN)

The database defaults to $SEAHORSE_DB, else ~/.seahorse/memory.db.`;

async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      db: { type: 'string' },
      port: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const mode = positionals[0] ?? 'stdio';
  if (values.help || !['stdio', 'http'].includes(mode) || positionals.length > 1) {
    // stdout belongs to the MCP protocol in stdio mode, so everything human goes to stderr.
    console.error(USAGE);
    process.exitCode = values.help ? 0 : 2;
    return;
  }

  const token = process.env.SEAHORSE_TOKEN;
  const port = values.port === undefined ? DEFAULT_PORT : Number(values.port);
  if (mode === 'http' && !token) {
    console.error('seahorse: set SEAHORSE_TOKEN before starting the HTTP server (stdio needs no token).');
    process.exitCode = 1;
    return;
  }
  if (mode === 'http' && (!Number.isInteger(port) || port < 0 || port > 65_535)) {
    console.error(`seahorse: invalid port ${values.port}`);
    process.exitCode = 2;
    return;
  }

  // Everything seahorse creates (the database, its WAL files) is readable by the owner only.
  process.umask(0o077);
  const dbPath = values.db ?? defaultDbPath();
  const sql = openSqlite(dbPath);
  // The default folder is seahorse's own, so keep it private even if it existed before.
  if (dirname(dbPath) === DEFAULT_DIR) chmodSync(DEFAULT_DIR, 0o700);
  const store = new SqlMemoryStore(sql);
  const shutdown = () => {
    sql.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  if (mode === 'stdio') {
    await buildServer(store).connect(new StdioServerTransport());
    process.stdin.on('end', shutdown);
    console.error(`seahorse: stdio, memory at ${dbPath}`);
    return;
  }

  const server = await startHttp({ port, token, store });
  const address = server.address();
  const actual = typeof address === 'object' && address ? address.port : port;
  console.error(`seahorse: http://127.0.0.1:${actual}/mcp, memory at ${dbPath}`);
}

await main(process.argv.slice(2));
