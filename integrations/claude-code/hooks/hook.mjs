// The memory's hooks for Claude Code. Plain Node, no dependencies; everything they do goes through the memory's own
// CLI (../server/memory.mjs), so the memory's rules stay in one place.
//
//   session-start  adds MEMORY.md to the session's context, and starts dreaming in the background
//                  when it is due
//   prompt         appends what the owner said to the raw log
//   stop           appends the reply to the raw log, so dreaming can tell which facts a reply relied on
//   dream          dreams every waiting day, one at a time (what session-start starts in the background)
//   import <origin> <file or folder>...
//                  run by hand: dreams documents from elsewhere, one at a time, into facts that cite
//                  import:<origin>/<file> (the memory keeps no copy). A folder gives its Markdown and text files,
//                  leaving out hidden ones and what Git ignores; a file dreamed before with the same text is skipped
//
// A hook never stops the session: whatever goes wrong is written to stderr and the hook exits 0 (import, run by
// hand, exits 1).
//
// Settings, all optional, from the environment Claude Code runs in:
//   MEMORY_DIR              the memory folder (default ~/.memory)
//   MEMORY_LOG              "off" when the client keeps the conversation in the raw log itself (`memory log`),
//                           so the prompt and stop hooks do not write it twice
//   MEMORY_DREAM            "off" to never dream in the background (the dream skill still works)
//   MEMORY_DREAM_HOURS      hours since the last dream before the next is due (default 24)
//   MEMORY_DREAM_SESSIONS   sessions since the last dream before the next is due (default 5)
//   MEMORY_CLAUDE           the claude command to dream with (default "claude"; an absolute path if needed)

import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const SERVER = join(import.meta.dirname, '..', 'server', 'memory.mjs');
const CLIENT = 'claude-code';
const CONTEXT_MAX = 9_000;
/** How long Claude Code may judge one day before the dream is given up. */
const JUDGE_MS = 20 * 60 * 1000;

function memoryDir() {
  return resolve(process.env.MEMORY_DIR || join(homedir(), '.memory'));
}

function memory(args, input) {
  const result = spawnSync(process.execPath, [SERVER, ...args], { input, encoding: 'utf8', maxBuffer: 256 << 20 });
  if (result.status !== 0) {
    const message = `memory ${args.join(' ')}: ${result.stderr || result.error?.message}`;
    if (result.status === PLAN_REFUSED) throw new PlanRefused(message);
    throw result.status === ALREADY_DREAMED ? new AlreadyDreamed(message) : new Error(message);
  }
  return result.stdout;
}

/** `memory dream apply` exits with this when it refuses the plan; anything else is not the plan's fault. */
const PLAN_REFUSED = 3;

/** The memory refused a plan and wrote nothing; its message says why. */
class PlanRefused extends Error {}

/** `memory dream begin --import` exits with this when the document was dreamed before with the same text. */
const ALREADY_DREAMED = 4;

class AlreadyDreamed extends Error {}

function log(speaker, text, input) {
  if (process.env.MEMORY_LOG === 'off') return;
  if (typeof text !== 'string' || text.trim() === '') return;
  const conversation = typeof input.session_id === 'string' ? input.session_id : undefined;
  memory(['log'], `${JSON.stringify({ speaker, text, client: CLIENT, conversation })}\n`);
}

/** The reply that just ended: from the hook's input, else the last assistant turn in the transcript. */
function lastReply(input) {
  if (typeof input.last_assistant_message === 'string') return input.last_assistant_message;
  if (typeof input.transcript_path !== 'string' || !existsSync(input.transcript_path)) return undefined;
  const parts = [];
  for (const line of readFileSync(input.transcript_path, 'utf8').split('\n')) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const content = entry?.message?.content;
    if (entry?.type === 'user' && (typeof content === 'string' || content?.some?.((c) => c.type === 'text'))) {
      parts.length = 0; // a new prompt: the reply starts after it
    } else if (entry?.type === 'assistant' && Array.isArray(content)) {
      for (const c of content) if (c.type === 'text' && typeof c.text === 'string') parts.push(c.text);
    }
  }
  return parts.length ? parts.join('\n\n') : undefined;
}

function sessionStart() {
  const dir = memoryDir();
  const notes = Object.entries(JSON.parse(memory(['notes'])))
    .filter(([, text]) => typeof text === 'string' && text.trim() !== '')
    .map(([name, text]) => `### ${name}\n${text.trim()}`);
  try {
    dreamIfDue(dir);
  } catch (error) {
    console.error(`memory: ${error.message}`);
  }
  if (notes.length === 0) return;
  let context = `## Memory\nWhat to always know about the owner, from the memory (MCP server "memory").\n\n${notes.join('\n\n')}`;
  if (context.length > CONTEXT_MAX)
    context = `${context.slice(0, CONTEXT_MAX)}\n…(cut; read the rest with the memory's read tool)`;
  process.stdout.write(
    JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } }),
  );
}

/** Whether dreaming is due, from the memory's status: enough time and enough sessions since the last dream. */
export function isDue(status, now, hours, sessions) {
  if (status.running || status.days_waiting.length === 0 || status.since === null) return false;
  if (now - Date.parse(status.since) < hours * 60 * 60 * 1000) return false;
  return status.sessions_since >= sessions;
}

function number(name, fallback) {
  const value = Number(process.env[name]);
  return process.env[name] !== undefined && Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** Start dreaming in the background when it is due: this hook again, as `dream`, detached from the session. */
function dreamIfDue(dir) {
  if (process.env.MEMORY_DREAM === 'off') return;
  const status = JSON.parse(memory(['dream', 'status']));
  if (!isDue(status, Date.now(), number('MEMORY_DREAM_HOURS', 24), number('MEMORY_DREAM_SESSIONS', 5))) return;
  // Its messages go next to the memory folder, not into it (the folder is the memory, kept in Git).
  const out = openSync(join(dirname(dir), `${basename(dir)}-dream.log`), 'a', 0o600);
  try {
    spawn(process.execPath, [import.meta.filename, 'dream'], {
      cwd: tmpdir(),
      env: { ...process.env, MEMORY_DIR: dir },
      detached: true,
      stdio: ['ignore', out, out],
    })
      .on('error', (error) => console.error(`memory: could not start dreaming: ${error.message}`))
      .unref();
  } finally {
    closeSync(out);
  }
}

/**
 * Dream every waiting day with the memory's CLI (`memory dream`). Claude Code headless judges each day, signed in
 * the way it already is, so it runs on the owner's own subscription: no API key, no tools at all and none of the
 * owner's settings, plugins, hooks or MCP servers. It only reads the day and answers with a plan in the plan's JSON
 * Schema; the CLI checks and applies it. A refused plan is judged once more with the reason, then given up.
 */
export function dream() {
  for (const seen = new Set(); ; ) {
    const status = JSON.parse(memory(['dream', 'status']));
    if (status.running || status.days_waiting.length === 0) return;
    const start = JSON.parse(memory(['dream', 'begin', '--json']));
    // A day that comes back after it was applied would loop for ever.
    if (seen.has(start.day)) {
      memory(['dream', 'abort', '--token', start.token]);
      throw new Error(`${start.day} is still waiting after it was dreamed`);
    }
    seen.add(start.day);
    dreamHeld(start, start.day);
  }
}

/** Dream each file, and each document in each folder, as a document from elsewhere named <origin>/<path>, one at a time. */
export function importDocuments(origin, paths) {
  if (!origin || paths.length === 0)
    throw new Error('give an origin and the files: import <origin> <file or folder>...');
  for (const file of documents(paths)) {
    const name = `${origin}/${file.replace(/^\.\//, '')}`;
    let start;
    try {
      start = JSON.parse(memory(['dream', 'begin', '--json', '--import', name, '--file', file]));
    } catch (error) {
      if (!(error instanceof AlreadyDreamed)) throw error;
      console.log(`memory: import:${name} was dreamed before with this text, skipped`);
      continue;
    }
    dreamHeld(start, `import:${name}`);
  }
}

const DOCUMENT = /\.(md|markdown|txt)$/i;

/** The files given, and in each folder given its Markdown and text files, without hidden ones or what Git ignores. */
export function documents(paths) {
  const found = [];
  const walk = (path) => {
    for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.')) continue;
      const child = join(path, entry.name);
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile() && DOCUMENT.test(entry.name)) found.push(child);
    }
  };
  const given = [];
  for (const raw of paths) {
    const path = raw.replace(/^\.\//, '').replace(/\/+$/, '');
    if (statSync(path).isDirectory()) walk(path);
    else given.push(path);
  }
  const ignored = gitIgnored(found);
  return [...given, ...found.filter((file) => !ignored.has(file))];
}

function gitIgnored(files) {
  if (files.length === 0) return new Set();
  const result = spawnSync('git', ['check-ignore', '--stdin', '-z'], { input: files.join('\0'), encoding: 'utf8' });
  return new Set(result.status === 0 ? result.stdout.split('\0').filter(Boolean) : []);
}

/** Judge the held day or document and apply the plan; a refused plan is judged once more, then given up. */
function dreamHeld(start, item) {
  try {
    let refused;
    for (let attempt = 0; ; attempt++) {
      const plan = judge(start, refused);
      try {
        const done = JSON.parse(memory(['dream', 'apply', '--token', start.token], JSON.stringify(plan)));
        console.log(
          `memory: dreamed ${item}: ${done.added.length} added, ${done.overwritten} overwritten, ${done.graded} graded`,
        );
        return;
      } catch (error) {
        if (!(error instanceof PlanRefused) || attempt > 0) throw error;
        refused = error.message;
      }
    }
  } catch (error) {
    try {
      memory(['dream', 'abort', '--token', start.token]);
    } catch {}
    throw error;
  }
}

/** One day's or document's plan from Claude Code headless: the instructions as its system prompt, the material on stdin. */
function judge(start, refused) {
  const env = { ...process.env, MEMORY_DREAMING: '1' };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  const prompt = [
    start.material,
    refused
      ? `Your last plan for this ${start.day ? 'day' : 'document'} was refused:\n${refused}\nAnswer with a fixed plan.`
      : `Answer with your plan for this ${start.day ? 'day' : 'document'}.`,
  ].join('\n\n');
  const result = spawnSync(
    process.env.MEMORY_CLAUDE || 'claude',
    [
      '-p',
      '--system-prompt',
      start.instructions,
      '--json-schema',
      JSON.stringify(start.schema),
      '--output-format',
      'json',
      '--tools',
      '',
      '--strict-mcp-config',
      '--setting-sources',
      '',
      '--no-session-persistence',
    ],
    { input: prompt, cwd: tmpdir(), env, encoding: 'utf8', maxBuffer: 256 << 20, timeout: JUDGE_MS },
  );
  if (result.error) throw new Error(`could not run claude: ${result.error.message}`);
  let answer;
  try {
    answer = JSON.parse(result.stdout);
  } catch {
    throw new Error(
      `claude answered no JSON (exit ${result.status}): ${(result.stderr || result.stdout).slice(0, 2000)}`,
    );
  }
  if (answer.is_error || typeof answer.structured_output !== 'object' || answer.structured_output === null) {
    throw new Error(`claude gave no plan: ${String(answer.result ?? answer.subtype).slice(0, 2000)}`);
  }
  return answer.structured_output;
}

function main() {
  // The background dream's own Claude Code must not log itself or start another dream.
  if (process.env.MEMORY_DREAMING) return;
  const event = process.argv[2];
  let input = {};
  if (event !== 'dream' && event !== 'import') {
    try {
      input = JSON.parse(readFileSync(0, 'utf8') || '{}');
    } catch {}
  }
  if (event === 'session-start') sessionStart();
  else if (event === 'dream') dream();
  else if (event === 'import') importDocuments(process.argv[3], process.argv.slice(4));
  else if (event === 'prompt') log('owner', input.prompt, input);
  else if (event === 'stop') log('assistant', lastReply(input), input);
}

// Run only as a script (tests import it), comparing real paths: the plugin may be reached through a link.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(import.meta.filename)) {
  try {
    main();
  } catch (error) {
    console.error(`memory: ${error.message}`);
    // Only the owner runs import, by hand, and wants to know it failed; a hook still never stops the session.
    if (process.argv[2] === 'import') process.exitCode = 1;
  }
}
