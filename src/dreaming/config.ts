// The owner's settings for the nightly job, in config.json at the top of the memory folder. It holds no
// secrets: the default model signs in the way the Claude Code CLI already does on this machine.
//
//   {
//     "dreaming": {
//       "after": { "hours": 24, "sessions": 5 },
//       "model": { "kind": "claude-code" }
//     }
//   }
//
// "after" says when the night is due: this many hours since the last dream, and this many sessions started
// since then (run.ts). "model" picks who judges:
//   { "kind": "claude-code", "command"?: "claude", "model"?: "sonnet" }   Claude Code run headless, signed in with
//                                                                          the owner's own subscription (the default)
//   { "kind": "local", "url": "http://127.0.0.1:11434/v1", "model": "..." } a model on this machine behind an
//                                                                          OpenAI-compatible chat completions API

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

export const CONFIG_FILE = 'config.json';
export const DEFAULT_AFTER = { hours: 24, sessions: 5 };

const ClaudeCode = z.strictObject({
  kind: z.literal('claude-code'),
  command: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
});

const Local = z.strictObject({
  kind: z.literal('local'),
  url: z.url({ protocol: /^https?$/ }).refine(isLoopback, 'a local model must be on this machine (localhost)'),
  model: z.string().min(1),
});

const After = z.strictObject({
  hours: z.number().min(0).default(DEFAULT_AFTER.hours),
  sessions: z.number().int().min(0).default(DEFAULT_AFTER.sessions),
});

const Config = z.strictObject({
  dreaming: z
    .strictObject({
      after: After.default(DEFAULT_AFTER),
      model: z.discriminatedUnion('kind', [ClaudeCode, Local]).default({ kind: 'claude-code' }),
    })
    .default({ after: DEFAULT_AFTER, model: { kind: 'claude-code' } }),
});

export type ModelConfig = z.infer<typeof ClaudeCode> | z.infer<typeof Local>;
export type Settings = z.infer<typeof Config>;

/** Read config.json from the memory folder; a folder without one gets the defaults. */
export function loadConfig(dir: string): Settings {
  const path = join(dir, CONFIG_FILE);
  let raw: unknown = {};
  if (existsSync(path)) {
    try {
      raw = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      throw new Error(`${CONFIG_FILE} is not JSON: ${(error as Error).message}`);
    }
  }
  const parsed = Config.safeParse(raw);
  if (!parsed.success) throw new Error(`${CONFIG_FILE}: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

/** The memory leaves this machine only for the default model, so a "local" one must really be local. */
function isLoopback(url: string): boolean {
  const host = new URL(url).hostname;
  return host === 'localhost' || host === '[::1]' || /^127(\.\d{1,3}){3}$/.test(host);
}
