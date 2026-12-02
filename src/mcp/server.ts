// The only way in: an MCP server with three tools, rg, read and edit. Every AI client connects the same way.
// Facts are never written here; the nightly job (src/dreaming/) writes them. Every call is kept in the
// raw log, which is where the nightly job later finds what was used.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { EDITABLE, type Memory, MemoryError } from '../memory/memory.ts';
import { RG_HELP, RgUsageError } from '../memory/rg.ts';

export const SERVER_INSTRUCTIONS = [
  "seahorse is a long-term memory shared by every AI the owner uses, kept as Markdown files in the owner's own words.",
  'At the start, read SOUL.md, USER.md, AGENTS.md and MEMORY.md with read and keep them in context; read MEMORY.md before searching.',
  'Search the facts with rg, which takes ripgrep arguments and prints ripgrep output, most-retrievable files first. Rephrase and search again as needed.',
  "Follow a fact's source to the raw log lines with read when the exact words matter, and tell the owner where a fact came from.",
  'Facts are written only at night. When the owner asks you to remember something, append it to MEMORY.md with edit (old_string empty).',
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
  const server = new McpServer({ name: 'seahorse', version: '0.2.0' }, { instructions: SERVER_INSTRUCTIONS });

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
        'Read SOUL.md, USER.md, AGENTS.md, MEMORY.md, a fact (facts/<name>.md) or raw log lines (log/<YYYY-MM-DD>.jsonl, the source of a fact). Lines come numbered from 1.',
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
      title: 'Edit SOUL.md, USER.md or MEMORY.md',
      description:
        'Replace old_string with new_string in SOUL.md, USER.md (at most 4,000 characters) or MEMORY.md. old_string must appear once unless replace_all is set; an empty old_string appends new_string. AGENTS.md and facts cannot be edited: facts are written at night. To remember something the owner asked you to keep, append it to MEMORY.md.',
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
