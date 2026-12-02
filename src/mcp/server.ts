// The only way in: an MCP server with three tools, rg, read and edit, and USER.md and MEMORY.md as resources a
// client can load at the start of each conversation. Every AI client connects the same way.
// Facts are never written here; the nightly job (src/dreaming/) writes them. Every call is kept in the
// raw log, which is where the nightly job later finds what was used.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { EDITABLE, type Memory, MemoryError, NOTES, USER_MAX_CHARS } from '../memory/memory.ts';
import { RG_HELP, RgUsageError } from '../memory/rg.ts';

/** Each note's resource URI, e.g. seahorse:///USER.md. */
export const noteUri = (name: (typeof NOTES)[number]) => `seahorse:///${name}`;

export const SERVER_INSTRUCTIONS = [
  "seahorse is a long-term memory shared by every AI the owner uses, kept as Markdown files in the owner's own words.",
  `USER.md (what to always know about the owner) and MEMORY.md (the most important points and a table of contents) are resources, ${noteUri('USER.md')} and ${noteUri('MEMORY.md')}.`,
  'Keep both in context from the start of each conversation; if they are not there, read them with read. Read MEMORY.md before searching.',
  'Search the facts with rg, which takes ripgrep arguments and prints ripgrep output, most-retrievable files first. Rephrase and search again as needed.',
  "Follow a fact's source to the raw log lines with read when the exact words matter, and tell the owner where a fact came from.",
  'Do not write facts: they are written only at night, and corrections are found in the conversation and applied then.',
  'When the owner asks you to remember something, append it to MEMORY.md with edit (old_string empty); the night turns it into a fact.',
].join(' ');

/** Stateless Streamable HTTP: one server per POST, JSON responses, no sessions. Auth is the caller's job. */
export async function handleMcp(request: Request, memory: Memory, options: ServerOptions = {}): Promise<Response> {
  if (request.method !== 'POST') {
    // Stateless, so no SSE GET stream and no session DELETE.
    return new Response('method not allowed', { status: 405, headers: { Allow: 'POST' } });
  }
  const server = buildServer(memory, options);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(request);
}

export interface ServerOptions {
  /** Called after a client starts a session and it is logged (the night uses this to see if it is due). */
  onSession?: () => void;
}

export function buildServer(memory: Memory, options: ServerOptions = {}): McpServer {
  const server = new McpServer({ name: 'seahorse', version: '0.3.0' }, { instructions: SERVER_INSTRUCTIONS });
  server.server.oninitialized = () => {
    try {
      memory.log({ kind: 'session', client: server.server.getClientVersion()?.name });
      options.onSession?.();
    } catch (error) {
      console.error(`seahorse: could not record the session: ${(error as Error).message}`);
    }
  };

  const about: Record<(typeof NOTES)[number], string> = {
    'USER.md': `What to always know about the owner, at most ${USER_MAX_CHARS.toLocaleString('en')} characters. Rewritten every night.`,
    'MEMORY.md': 'The most important points and a table of contents. Read before searching. Rewritten every night.',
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
      title: 'Search facts',
      description: `Search the facts in facts/ with ripgrep's arguments; the output is ripgrep's (path:line:text). Files that match come most-retrievable first. Read a file with read.\n${RG_HELP}`,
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
        'Read USER.md, MEMORY.md, a fact (facts/<name>.md) or raw log lines (log/<YYYY-MM-DD>.jsonl, the source of a fact). Lines come numbered from 1.',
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
        memory.log({ kind: 'tool', tool: 'read', args: { path, offset, limit }, files: [path] });
        return text;
      }),
  );

  server.registerTool(
    'edit',
    {
      title: 'Edit USER.md or MEMORY.md',
      description:
        'Replace old_string with new_string in USER.md (at most 4,000 characters) or MEMORY.md. old_string must appear once unless replace_all is set; an empty old_string appends new_string. Facts cannot be edited: they are written at night. To remember something the owner asked you to keep, append it to MEMORY.md.',
      inputSchema: {
        file: z.enum(EDITABLE),
        old_string: z.string().max(20_000),
        new_string: z.string().max(20_000),
        replace_all: z.boolean().optional(),
      },
    },
    ({ file, old_string, new_string, replace_all }) =>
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
