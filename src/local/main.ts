#!/usr/bin/env node
// seahorse on your own machine: one process over one folder of Markdown files, kept in Git.
import { spawn } from 'node:child_process';
import { chmodSync, closeSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from '../dreaming/config.ts';
import { modelDreamer } from '../dreaming/dreamer.ts';
import { modelFor } from '../dreaming/model.ts';
import { dreamDue, runNights } from '../dreaming/run.ts';
import { buildServer } from '../mcp/server.ts';
import { Memory } from '../memory/memory.ts';
import { startHttp } from './http.ts';

const DEFAULT_PORT = 8791;
const DEFAULT_DIR = join(homedir(), '.seahorse');

const USAGE = `Usage:
  seahorse [stdio] [--dir <path>]             MCP over stdin/stdout (default)
  seahorse http [--port <n>] [--dir <path>]   MCP over HTTP on 127.0.0.1 (needs SEAHORSE_TOKEN)
  seahorse log [--dir <path>]                 append conversation to the raw log: one JSON object per
                                              stdin line, {"speaker": "...", "text": "..."} plus optional
                                              "client" and "conversation"
  seahorse night [--dir <path>] [--if-due]    dream every day of raw log not dreamed yet, up to yesterday;
                                              with --if-due only when it is due (see below)

The memory folder defaults to $SEAHORSE_DIR, else ~/.seahorse. Its config.json picks the model and
when the night is due: by default 24 hours after the last dream once 5 sessions have started since, checked
each time a client starts a session; the night then runs in the background.`;

const MODES = ['stdio', 'http', 'log', 'night'];

async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      dir: { type: 'string' },
      port: { type: 'string' },
      'if-due': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const mode = positionals[0] ?? 'stdio';
  if (values.help || !MODES.includes(mode) || positionals.length > 1) {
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

  // Everything seahorse creates is readable by the owner only.
  process.umask(0o077);
  const dir = resolve(values.dir ?? (process.env.SEAHORSE_DIR || DEFAULT_DIR));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // The default folder is seahorse's own, so keep it private even if it existed before.
  if (dir === DEFAULT_DIR) chmodSync(DEFAULT_DIR, 0o700);
  const memory = new Memory(dir);

  if (mode === 'log') {
    appendConversation(memory, readFileSync(0, 'utf8'));
    return;
  }
  if (mode === 'night') {
    const config = loadConfig(dir);
    if (values['if-due'] && !dreamDue(memory, config.dreaming.after)) return;
    const done = await runNights(memory, modelDreamer(modelFor(config.dreaming.model)), (day) =>
      console.error(
        `seahorse: dreamed ${day.day}: ${day.added.length} added, ${day.overwritten} overwritten, ${day.graded} graded`,
      ),
    );
    if (done.length === 0) console.error('seahorse: nothing to dream');
    return;
  }

  const onSession = () => startNightIfDue(dir, memory);
  const shutdown = () => process.exit(0);
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  if (mode === 'stdio') {
    await buildServer(memory, { onSession }).connect(new StdioServerTransport());
    process.stdin.on('end', shutdown);
    console.error(`seahorse: stdio, memory at ${dir}`);
    return;
  }

  const server = await startHttp({ port, token, memory, onSession });
  const address = server.address();
  const actual = typeof address === 'object' && address ? address.port : port;
  console.error(`seahorse: http://127.0.0.1:${actual}/mcp, memory at ${dir}`);
}

/**
 * Start the night in the background when it is due. It runs as its own process, apart from the client's
 * session, so a slow model never holds up an answer; it checks again under its own lock before it starts.
 */
function startNightIfDue(dir: string, memory: Memory): void {
  let due: boolean;
  try {
    due = dreamDue(memory, loadConfig(dir).dreaming.after);
  } catch (error) {
    console.error(`seahorse: cannot tell whether the night is due: ${(error as Error).message}`);
    return;
  }
  if (!due) return;
  // Its messages go next to the memory folder, not into it (the folder is the memory, kept in Git).
  const out = openSync(join(dirname(dir), `${basename(dir)}-night.log`), 'a', 0o600);
  try {
    spawn(process.execPath, [resolve(import.meta.filename), 'night', '--if-due', '--dir', dir], {
      detached: true,
      stdio: ['ignore', out, out],
    }).unref();
    console.error('seahorse: the night is due; dreaming in the background');
  } finally {
    closeSync(out);
  }
}

/** Check every line first, then append them all, so a bad line leaves the raw log untouched. */
function appendConversation(memory: Memory, input: string): void {
  const entries = input
    .split('\n')
    .map((line, i) => ({ line: line.trim(), n: i + 1 }))
    .filter(({ line }) => line !== '')
    .map(({ line, n }) => {
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        throw new Error(`line ${n} is not JSON`);
      }
      const v = value as Record<string, unknown>;
      const optional = (key: string) => v[key] === undefined || typeof v[key] === 'string';
      if (typeof v.speaker !== 'string' || !v.speaker || typeof v.text !== 'string' || !v.text) {
        throw new Error(`line ${n} needs "speaker" and "text"`);
      }
      if (!optional('client') || !optional('conversation')) {
        throw new Error(`line ${n}: "client" and "conversation" must be strings`);
      }
      return {
        kind: 'message' as const,
        speaker: v.speaker,
        text: v.text,
        client: v.client as string | undefined,
        conversation: v.conversation as string | undefined,
      };
    });
  for (const entry of entries) console.log(memory.log(entry));
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(`seahorse: ${(error as Error).message}`);
  process.exitCode = 1;
});
