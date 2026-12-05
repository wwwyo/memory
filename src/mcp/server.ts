// The way in for conversations: an MCP server with three tools, rg, read and edit, and MEMORY.md as a resource a
// client can load at the start of each conversation; every call is kept in the raw log, which is where dreaming
// later finds what was used. Dreaming is not here: a client runs it between conversations with the CLI
// (`memory dream`, src/local/main.ts), so no conversation carries its tools. Every AI client connects the same way.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { EDITABLE, MEMORY_MAX_CHARS, type Memory, MemoryError, NOTES } from '../memory/memory.ts';
import { RG_HELP, RgUsageError } from '../memory/rg.ts';

/** Each note's resource URI, e.g. memory:///MEMORY.md. */
export const noteUri = (name: (typeof NOTES)[number]) => `memory:///${name}`;

export const SERVER_INSTRUCTIONS = [
  "This is a long-term memory shared by every AI the owner uses, kept as Markdown files in the owner's own words.",
  `MEMORY.md (what to always know about the owner, the most important points and a table of contents) is a resource, ${noteUri('MEMORY.md')}.`,
  'Keep it in context from the start of each conversation; if it is not there, read it with read. Read it before searching.',
  'Search with rg, which takes ripgrep arguments and prints ripgrep output: facts (facts/, most-retrievable files first) and then the raw log of what was said (log/, newest day first). The path says which a line is: facts/<name>.md is a fact, log/<day>.jsonl is the raw log. Rephrase and search again as needed.',
  'Each fact is one kind, named in its head: semantic (what is true of the owner and those around them), episodic (what happened on a day) or procedural (how something is done). Facts have no tags; search for the names in their text.',
  "Follow a fact's source with read when the exact words matter (log/<day>.jsonl#L<n> is a raw log line, import:<origin>/<id> the document at import/<origin>/<id>), and tell the owner where a fact came from.",
  'Do not write facts: they are written only by dreaming, and corrections are found in the conversation and applied then.',
  'When the owner asks you to remember something, append it to MEMORY.md with edit (old_string empty); dreaming turns it into a fact.',
].join(' ');

/** Stateless Streamable HTTP: one server per POST, JSON responses, no sessions. Auth is the caller's job. */
export async function handleMcp(request: Request, memory: Memory): Promise<Response> {
  if (request.method !== 'POST') {
    // Stateless, so no SSE GET stream and no session DELETE.
    return new Response('method not allowed', { status: 405, headers: { Allow: 'POST' } });
  }
  const server = buildServer(memory);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(request);
}

export function buildServer(memory: Memory): McpServer {
  const server = new McpServer({ name: 'memory', version: '0.8.0' }, { instructions: SERVER_INSTRUCTIONS });
  server.server.oninitialized = () => {
    try {
      // Each session is logged, so a client can tell from `memory dream status` how much the memory was used.
      memory.log({ kind: 'session', client: server.server.getClientVersion()?.name });
    } catch (error) {
      console.error(`memory: could not record the session: ${(error as Error).message}`);
    }
  };

  const about: Record<(typeof NOTES)[number], string> = {
    'MEMORY.md': `What to always know about the owner, the most important points and a table of contents, at most ${MEMORY_MAX_CHARS.toLocaleString('en')} characters. Keep in context; read before searching. Rewritten when the memory dreams.`,
  };
  for (const name of NOTES) {
    server.registerResource(
      name,
      noteUri(name),
      { title: name, description: about[name], mimeType: 'text/markdown' },
      (uri) => {
        const text = memory.note(name);
        memory.log({ kind: 'tool', tool: 'resource', args: { uri: uri.href }, files: [name] });
        return { contents: [{ uri: uri.href, mimeType: 'text/markdown', text }] };
      },
    );
  }

  server.registerTool(
    'rg',
    {
      title: 'Search the memory',
      description: `Search facts (facts/) and the raw log (log/) with ripgrep's arguments; the output is ripgrep's (path:line:text). The path says which a line is: facts/<name>.md is a fact, log/<day>.jsonl is what was said that day, its line the one a fact cites as log/<day>.jsonl#L<line>. Facts come first, most-retrievable first, then the raw log, newest day first; in the raw log only what was said is searched, not tool calls. Read a file with read.\n${RG_HELP}`,
      inputSchema: {
        args: z.array(z.string().max(2_000)).min(1).max(40).describe('ripgrep arguments, e.g. ["-i", "tomato"].'),
      },
    },
    ({ args }) =>
      answer(() => {
        const result = memory.rg(args);
        memory.log({ kind: 'tool', tool: 'rg', args, files: result.files });
        return result.output;
      }),
  );

  server.registerTool(
    'read',
    {
      title: 'Read a memory file',
      description:
        'Read MEMORY.md, a fact (facts/<name>.md), raw log lines (log/<YYYY-MM-DD>.jsonl) or an imported document (import/<origin>/<id>), the sources of facts. Lines come numbered from 1.',
      inputSchema: {
        path: z
          .string()
          .min(1)
          .max(300)
          .describe('e.g. "MEMORY.md", "facts/2026-12-02-001.md", "log/2026-12-02.jsonl".'),
        offset: z.number().int().min(1).optional().describe('First line to read (default 1).'),
        limit: z.number().int().min(1).max(2_000).optional().describe('How many lines (default 2000).'),
      },
    },
    ({ path, offset, limit }) =>
      answer(() => {
        const text = memory.read(path, offset, limit);
        // Lines past the end of a file read nothing, so they do not count as reading it.
        memory.log({ kind: 'tool', tool: 'read', args: { path, offset, limit }, files: text === '' ? [] : [path] });
        return text;
      }),
  );

  server.registerTool(
    'edit',
    {
      title: 'Edit MEMORY.md',
      description: `Replace old_string with new_string in MEMORY.md (at most ${MEMORY_MAX_CHARS.toLocaleString('en')} characters). old_string must appear once unless replace_all is set; an empty old_string appends new_string. Facts cannot be edited: they are written by dreaming. To remember something the owner asked you to keep, append it to MEMORY.md.`,
      inputSchema: {
        file: z.enum(EDITABLE).optional().describe('MEMORY.md, the only note (default).'),
        old_string: z.string().max(20_000),
        new_string: z.string().max(20_000),
        replace_all: z.boolean().optional(),
      },
    },
    ({ file = 'MEMORY.md', old_string, new_string, replace_all }) =>
      answer(() => {
        memory.edit(file, old_string, new_string, replace_all);
        memory.log({ kind: 'tool', tool: 'edit', args: { file, old_string, new_string, replace_all }, files: [file] });
        return `edited ${file}`;
      }),
  );

  return server;
}

/** A tool's text, or its usage error as a tool error the model can read and fix. */
function answer(run: () => string) {
  try {
    return { content: [{ type: 'text' as const, text: run() }] };
  } catch (error) {
    if (error instanceof MemoryError || error instanceof RgUsageError) {
      return { content: [{ type: 'text' as const, text: error.message }], isError: true };
    }
    throw error;
  }
}
