// The only way in: an MCP server with two tools. Any AI client (Jarvis, Claude, others) connects the same way.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import type { MemoryStore } from '../memory/model.ts';
import { DEFAULT_RECALL_LIMIT } from '../memory/sql-store.ts';

export const SERVER_INSTRUCTIONS = [
  'seahorse is a long-term memory shared by every AI the owner uses.',
  'Call recall before answering anything that may depend on what the owner said before, and tell the owner where a recalled memory came from (the sources).',
  "Call remember with the owner's words exactly as spoken, in the language they were spoken in. Do not translate or summarise.",
  'When the owner corrects or changes something, recall first and pass the outdated memory ids as supersedes. That is how memories are forgotten; there is no delete.',
].join(' ');

/** Stateless Streamable HTTP: one server per POST, JSON responses, no sessions. Auth is the caller's job. */
export async function handleMcp(request: Request, store: MemoryStore): Promise<Response> {
  if (request.method !== 'POST') {
    // Stateless, so no SSE GET stream and no session DELETE.
    return new Response('method not allowed', { status: 405, headers: { Allow: 'POST' } });
  }
  const server = buildServer(store);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(request);
}

export function buildServer(store: MemoryStore): McpServer {
  const server = new McpServer({ name: 'seahorse', version: '0.1.0' }, { instructions: SERVER_INSTRUCTIONS });

  server.registerTool(
    'remember',
    {
      title: 'Remember what was said',
      description:
        'Keep the words exactly as spoken, in their original language, together with who said them and where. Kept forever. To overwrite outdated memories, pass their ids (from recall) as supersedes.',
      inputSchema: {
        text: z.string().min(1).max(20_000).describe('The words exactly as spoken. Do not translate or summarise.'),
        speaker: z.string().min(1).max(200).describe('Who said it, e.g. "owner" or "assistant".'),
        source: z.object({
          kind: z.enum(['chat', 'voice', 'tool']).describe('How it was captured.'),
          client: z.string().min(1).max(200).describe('Your client name, e.g. "jarvis".'),
          conversationId: z.string().max(200).optional(),
        }),
        lang: z.string().max(35).optional().describe('BCP 47 tag of the spoken language, if known.'),
        at: z.number().int().nonnegative().optional().describe('When it was said, Unix ms. Defaults to now.'),
        supersedes: z.array(z.string()).max(50).optional().describe('Ids of memories this overwrites.'),
      },
    },
    async (input) => json(await store.remember(input)),
  );

  server.registerTool(
    'recall',
    {
      title: 'Recall memories',
      description:
        'Find what the owner said that relates to the query. Each memory comes with the original records it rests on (sources): check the memory against them and tell the owner where it came from. Recalling a memory strengthens it.',
      inputSchema: {
        query: z.string().min(1).max(2_000).describe('What to look for, in any language.'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe(`At most this many. Default ${DEFAULT_RECALL_LIMIT}.`),
      },
    },
    async (input) => json(await store.recall(input)),
  );

  return server;
}

function json(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] };
}
