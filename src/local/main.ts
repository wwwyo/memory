#!/usr/bin/env node
// memory on your own machine: one process over one folder of Markdown files, kept in Git.
import { chmodSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import type { ImportSource } from '../dreaming/documents.ts';
import { abortDream, applyDream, beginDream, dreamStatus } from '../dreaming/dream.ts';
import { Plan } from '../dreaming/plan.ts';
import { buildServer } from '../mcp/server.ts';
import { Memory, PlanRefused } from '../memory/memory.ts';
import { startHttp } from './http.ts';

const DEFAULT_PORT = 8791;
const DEFAULT_DIR = join(homedir(), '.memory');

const USAGE = `Usage:
  memory [stdio] [--dir <path>]             MCP over stdin/stdout (default)
  memory http [--port <n>] [--dir <path>]   MCP over HTTP on 127.0.0.1 (needs MEMORY_TOKEN)
  memory log [--dir <path>]                 append conversation to the raw log: one JSON object per
                                              stdin line, {"speaker": "...", "text": "..."} plus optional
                                              "client" and "conversation"
  memory notes [--dir <path>]               print MEMORY.md (JSON), for a client to keep in
                                              context from the start of a conversation
  memory dream status [--import <origin> --from <path>] [--dir <path>]
                                            print what a client needs to decide whether to dream now (JSON):
                                              the last dream, sessions since, days waiting, a dream running;
                                              with --import, also the documents of <path> waiting
  memory dream begin [--json] [--import <origin> --from <path>] [--dir <path>]
                                            hold the dream and print the oldest waiting day: a token, the
                                              instructions and the material (--json: also the plan's JSON
                                              Schema, as one JSON object). With --import, the first waiting
                                              document of <path> instead: a file, or a folder's Markdown and
                                              text files without hidden ones or what Git ignores. Its facts
                                              have no date and cite import:<origin>/<path in the folder>; the
                                              memory keeps no copy, and a document waits again only when its
                                              text changes
  memory dream apply --token <t> [--plan <file>] [--dir <path>]
                                            apply the plan for that day or document, JSON from the file or stdin; a
                                              refused plan changes nothing and the dream stays held (exit 3)
  memory dream abort --token <t> [--dir <path>]
                                            give the dream up; its day stays waiting

The memory folder defaults to $MEMORY_DIR, else ~/.memory. Dreaming turns past days of raw log, and documents
the owner brings in, into facts. A client runs it with \`memory dream\` when it decides to, with its own model:
begin, judge the day or document, apply, and again while days or documents are waiting.`;

const MODES = ['stdio', 'http', 'log', 'notes', 'dream'];
const DREAM_STEPS = ['status', 'begin', 'apply', 'abort'];

async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      dir: { type: 'string' },
      port: { type: 'string' },
      token: { type: 'string' },
      plan: { type: 'string' },
      import: { type: 'string' },
      from: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const mode = positionals[0] ?? 'stdio';
  const step = mode === 'dream' ? positionals[1] : undefined;
  const wrong =
    !MODES.includes(mode) ||
    positionals.length > (mode === 'dream' ? 2 : 1) ||
    (mode === 'dream' && !DREAM_STEPS.includes(step ?? '')) ||
    ((values.import !== undefined || values.from !== undefined) && step !== 'begin' && step !== 'status') ||
    (values.import === undefined) !== (values.from === undefined) ||
    ((step === 'apply' || step === 'abort') && !values.token);
  if (values.help || wrong) {
    // stdout belongs to the MCP protocol in stdio mode, so everything human goes to stderr.
    console.error(USAGE);
    process.exitCode = values.help ? 0 : 2;
    return;
  }

  const token = process.env.MEMORY_TOKEN;
  const port = values.port === undefined ? DEFAULT_PORT : Number(values.port);
  if (mode === 'http' && !token) {
    console.error('memory: set MEMORY_TOKEN before starting the HTTP server (stdio needs no token).');
    process.exitCode = 1;
    return;
  }
  if (mode === 'http' && (!Number.isInteger(port) || port < 0 || port > 65_535)) {
    console.error(`memory: invalid port ${values.port}`);
    process.exitCode = 2;
    return;
  }

  // Everything it creates is readable by the owner only.
  process.umask(0o077);
  const dir = resolve(values.dir ?? (process.env.MEMORY_DIR || DEFAULT_DIR));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // The default folder is the memory's own, so keep it private even if it existed before.
  if (dir === DEFAULT_DIR) chmodSync(DEFAULT_DIR, 0o700);
  const memory = new Memory(dir);

  if (mode === 'log') {
    appendConversation(memory, readFileSync(0, 'utf8'));
    return;
  }
  if (mode === 'dream') {
    const source =
      values.import === undefined || values.from === undefined
        ? undefined
        : { origin: values.import, from: values.from };
    dream(memory, step ?? '', { token: values.token ?? '', plan: values.plan, json: values.json === true, source });
    return;
  }
  if (mode === 'notes') {
    console.log(JSON.stringify({ 'MEMORY.md': memory.note('MEMORY.md') }, null, 2));
    return;
  }
  const shutdown = () => process.exit(0);
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  if (mode === 'stdio') {
    await buildServer(memory).connect(new StdioServerTransport());
    process.stdin.on('end', shutdown);
    console.error(`memory: stdio, memory at ${dir}`);
    return;
  }

  const server = await startHttp({ port, token, memory });
  const address = server.address();
  const actual = typeof address === 'object' && address ? address.port : port;
  console.error(`memory: http://127.0.0.1:${actual}/mcp, memory at ${dir}`);
}

interface DreamOptions {
  token: string;
  /** A file holding the plan, else stdin. */
  plan?: string;
  json: boolean;
  /** Where to take documents from instead of days. */
  source?: ImportSource;
}

/**
 * Dreaming, one step per call. Dreaming is not conversation, so these calls are not kept in the raw log, and they
 * are not MCP tools either: a conversation never needs them, so no client carries them in every turn.
 */
function dream(memory: Memory, step: string, { token, plan: file, json, source }: DreamOptions): void {
  if (step === 'status') {
    console.log(JSON.stringify(dreamStatus(memory, source), null, 2));
  } else if (step === 'begin') {
    const start = beginDream(memory, source);
    if (json) {
      // Without "$schema": a reader that does not know the 2020-12 meta-schema by its URL still takes it.
      const { $schema: _, ...schema } = z.toJSONSchema(Plan, { io: 'input' });
      console.log(JSON.stringify({ ...start, schema }));
    } else {
      console.log(
        [
          `token: ${start.token}`,
          start.day !== undefined ? `day: ${start.day}` : `import: ${start.import}`,
          '',
          start.instructions,
          '',
          start.material,
        ].join('\n'),
      );
    }
  } else if (step === 'apply') {
    const text = readFileSync(file ?? 0, 'utf8');
    let input: unknown;
    try {
      input = JSON.parse(text);
    } catch {
      throw new PlanRefused(`the plan ${file ? `in ${file}` : 'on stdin'} is not JSON`);
    }
    const plan = Plan.safeParse(input);
    if (!plan.success) throw new PlanRefused(`the plan is refused:\n${z.prettifyError(plan.error)}`);
    const done = applyDream(memory, token, plan.data);
    console.log(JSON.stringify(done, null, 2));
  } else {
    abortDream(memory, token);
    console.log(JSON.stringify({ aborted: true }));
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
  console.error(`memory: ${(error as Error).message}`);
  // A refused plan has its own code, so a client retries only that and gives up on anything else.
  process.exitCode = error instanceof PlanRefused ? 3 : 1;
});
