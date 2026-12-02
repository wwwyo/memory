// Who judges the night. A model takes the instructions, the material and a JSON Schema, and answers with one
// JSON value that follows the schema. Two are built in (config.ts says how to pick one):
//
// - claudeCode: the Claude Code CLI, run headless (`claude -p`), signed in the way it already is on this machine,
//   so it runs on the owner's own subscription. API-key variables are taken out of its environment so that
//   nothing switches it to pay-per-use. It gets no tools, no MCP servers and none of the owner's settings, and
//   runs in an empty folder, so it only reads what it is given and answers.
// - local: a model on this machine behind an OpenAI-compatible chat completions API (llama.cpp, LM Studio,
//   Ollama and others serve one).

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ModelConfig } from './config.ts';

export interface Ask {
  /** What the job is and the rules it keeps. */
  instructions: string;
  /** The day's material. */
  input: string;
  /** JSON Schema the answer must follow. */
  schema: Record<string, unknown>;
}

export interface Model {
  ask(ask: Ask): Promise<unknown>;
}

/** A night can be long; a model that has not answered by then has stopped. */
const TIMEOUT_MS = 30 * 60 * 1000;
/** Variables that would make Claude Code bill an API key instead of the owner's subscription. */
const API_KEY_VARIABLES = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];

export function modelFor(config: ModelConfig): Model {
  return config.kind === 'claude-code' ? claudeCode(config) : local(config);
}

export function claudeCode(options: { command?: string; model?: string; timeoutMs?: number } = {}): Model {
  return {
    async ask({ instructions, input, schema }) {
      const args = [
        '-p',
        '--output-format',
        'json',
        '--json-schema',
        JSON.stringify(schema),
        '--system-prompt',
        instructions,
        '--tools',
        '',
        '--strict-mcp-config',
        '--setting-sources',
        '',
        '--disable-slash-commands',
        '--no-session-persistence',
        ...(options.model ? ['--model', options.model] : []),
      ];
      const env = { ...process.env };
      for (const name of API_KEY_VARIABLES) delete env[name];
      // Started from inside a Claude Code session, the child would otherwise think it is nested.
      delete env.CLAUDECODE;
      const cwd = mkdtempSync(join(tmpdir(), 'seahorse-night-'));
      try {
        const out = await run(options.command ?? 'claude', args, input, { cwd, env }, options.timeoutMs ?? TIMEOUT_MS);
        return claudeAnswer(out);
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  };
}

/** `claude -p --output-format json` prints one result object; with --json-schema the answer is structured_output. */
function claudeAnswer(out: string): unknown {
  let result: { is_error?: boolean; result?: unknown; structured_output?: unknown };
  try {
    result = JSON.parse(out);
  } catch {
    throw new Error(`Claude Code did not answer in JSON: ${clip(out)}`);
  }
  if (result.is_error) throw new Error(`Claude Code failed: ${clip(String(result.result ?? ''))}`);
  if (result.structured_output !== undefined) return result.structured_output;
  if (typeof result.result === 'string') return parseJson(result.result);
  throw new Error('Claude Code gave no answer');
}

export function local(options: { url: string; model: string; timeoutMs?: number }): Model {
  return {
    async ask({ instructions, input, schema }) {
      const response = await fetch(`${options.url.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: options.model,
          messages: [
            { role: 'system', content: instructions },
            { role: 'user', content: input },
          ],
          response_format: { type: 'json_schema', json_schema: { name: 'night_plan', schema } },
          stream: false,
        }),
        // A redirect could send the memory off this machine, so none is followed.
        redirect: 'error',
        signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`the local model answered ${response.status}: ${clip(text)}`);
      const content = (parseJson(text) as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message
        ?.content;
      if (typeof content !== 'string') throw new Error('the local model gave no answer');
      return parseJson(content);
    },
  };
}

function run(
  command: string,
  args: string[],
  input: string,
  options: { cwd: string; env: NodeJS.ProcessEnv },
  timeoutMs: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      out += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      err += chunk;
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`could not start ${command}: ${error.message}`));
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      // A failed run may still print its result object, which says why.
      if (code === 0 || out.trim().startsWith('{')) resolve(out);
      else reject(new Error(`${command} exited with ${signal ?? code}: ${clip(err || out)}`));
    });
    child.stdin.on('error', () => {}); // a child that exits early closes its stdin; close reports why
    child.stdin.end(input);
  });
}

/** Parse a JSON answer, allowing the ```json fence some models put around it. */
function parseJson(text: string): unknown {
  const bare = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    return JSON.parse(bare);
  } catch {
    throw new Error(`the answer is not JSON: ${clip(text)}`);
  }
}

function clip(text: string): string {
  const one = text.trim().replace(/\s+/g, ' ');
  return one.length > 300 ? `${one.slice(0, 300)}…` : one;
}
