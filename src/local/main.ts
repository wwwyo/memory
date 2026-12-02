#!/usr/bin/env node
// seahorse on your own machine: one process over one folder of Markdown files, kept in Git.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from '../dreaming/config.ts';
import { modelDreamer } from '../dreaming/dreamer.ts';
import { modelFor } from '../dreaming/model.ts';
import { runNights } from '../dreaming/run.ts';
import { buildServer } from '../mcp/server.ts';
import { Memory } from '../memory/memory.ts';
import { startHttp } from './http.ts';
import { cronLine, type Job, launchdLabel, launchdPlist } from './schedule.ts';

const DEFAULT_PORT = 8791;
const DEFAULT_DIR = join(homedir(), '.seahorse');

const USAGE = `Usage:
  seahorse [stdio] [--dir <path>]             MCP over stdin/stdout (default)
  seahorse http [--port <n>] [--dir <path>]   MCP over HTTP on 127.0.0.1 (needs SEAHORSE_TOKEN)
  seahorse log [--dir <path>]                 append conversation to the raw log: one JSON object per
                                              stdin line, {"speaker": "...", "text": "..."} plus optional
                                              "client" and "conversation"
  seahorse night [--dir <path>]               dream every day of raw log not dreamed yet, up to yesterday
  seahorse schedule [--dir <path>] [--print | --remove]
                                              run the night every day at dreaming.at in config.json: a launchd
                                              agent on macOS (--print shows it, --remove takes it away), a cron
                                              line to add elsewhere

The memory folder defaults to $SEAHORSE_DIR, else ~/.seahorse. Its config.json picks the time and the model.`;

const MODES = ['stdio', 'http', 'log', 'night', 'schedule'];

async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      dir: { type: 'string' },
      port: { type: 'string' },
      print: { type: 'boolean' },
      remove: { type: 'boolean' },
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
    const done = await runNights(memory, modelDreamer(modelFor(config.dreaming.model)), (day) =>
      console.error(
        `seahorse: dreamed ${day.day}: ${day.added.length} added, ${day.overwritten} overwritten, ${day.graded} graded`,
      ),
    );
    if (done.length === 0) console.error('seahorse: nothing to dream');
    return;
  }
  if (mode === 'schedule') {
    schedule(dir, { print: values.print === true, remove: values.remove === true });
    return;
  }

  const shutdown = () => process.exit(0);
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  if (mode === 'stdio') {
    await buildServer(memory).connect(new StdioServerTransport());
    process.stdin.on('end', shutdown);
    console.error(`seahorse: stdio, memory at ${dir}`);
    return;
  }

  const server = await startHttp({ port, token, memory });
  const address = server.address();
  const actual = typeof address === 'object' && address ? address.port : port;
  console.error(`seahorse: http://127.0.0.1:${actual}/mcp, memory at ${dir}`);
}

function schedule(dir: string, options: { print: boolean; remove: boolean }): void {
  const job: Job = {
    node: process.execPath,
    main: resolve(import.meta.filename),
    dir,
    at: loadConfig(dir).dreaming.at,
    path: process.env.PATH ?? '/usr/bin:/bin',
    logFile:
      process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Logs', `${launchdLabel(dir)}.log`)
        : join(dirname(dir), `${basename(dir)}-night.log`),
  };
  if (process.platform !== 'darwin') {
    console.log(cronLine(job));
    console.error('seahorse: add this line with `crontab -e` to run the night every day.');
    return;
  }
  const label = launchdLabel(dir);
  const plist = join(homedir(), 'Library', 'LaunchAgents', `${label}.plist`);
  if (options.print) {
    console.log(launchdPlist(job));
    return;
  }
  const domain = `gui/${process.getuid?.() ?? ''}`;
  // Take an earlier one away first, so a changed time replaces it.
  try {
    execFileSync('launchctl', ['bootout', `${domain}/${label}`], { stdio: 'ignore' });
  } catch {}
  if (options.remove) {
    if (existsSync(plist)) rmSync(plist);
    console.error(`seahorse: the night no longer runs for ${dir}`);
    return;
  }
  mkdirSync(dirname(plist), { recursive: true });
  writeFileSync(plist, launchdPlist(job), { mode: 0o600 });
  execFileSync('launchctl', ['bootstrap', domain, plist], { stdio: 'inherit' });
  console.error(`seahorse: the night runs every day at ${job.at} (${plist}); messages go to ${job.logFile}`);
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
