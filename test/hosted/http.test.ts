import { expect, test } from 'vitest';
import { handleMcp } from '../../src/hosted/mcp.ts';
import { handleRequest } from '../../src/http.ts';
import { storeWithClock } from './helpers.ts';

const TOKEN = 'test-token';

function call(
  store: ReturnType<typeof storeWithClock>['store'],
  body: unknown,
  init: { auth?: string; path?: string } = {},
) {
  const request = new Request(`https://seahorse.example${init.path ?? '/mcp'}`, {
    method: 'POST',
    headers: {
      Authorization: init.auth ?? `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(body),
  });
  return handleRequest(request, TOKEN, (r) => handleMcp(r, store));
}

const rpc = (id: number, method: string, params: unknown) => ({ jsonrpc: '2.0', id, method, params });

test('refuses a wrong token, and every request when no token is configured', async () => {
  const { store } = storeWithClock();
  expect((await call(store, {}, { auth: 'Bearer nope' })).status).toBe(401);
  const open = await handleRequest(new Request('https://seahorse.example/mcp', { method: 'POST' }), undefined, (r) =>
    handleMcp(r, store),
  );
  expect(open.status).toBe(401);
});

test('only /mcp exists', async () => {
  const { store } = storeWithClock();
  expect((await call(store, {}, { path: '/' })).status).toBe(404);
});

test('lists exactly remember and recall', async () => {
  const { store } = storeWithClock();
  const res = await call(store, rpc(1, 'tools/list', {}));
  const body = (await res.json()) as { result: { tools: { name: string }[] } };
  expect(body.result.tools.map((t) => t.name).sort()).toEqual(['recall', 'remember']);
});

test('remember then recall over MCP returns the sources', async () => {
  const { store } = storeWithClock();
  await call(
    store,
    rpc(1, 'tools/call', {
      name: 'remember',
      arguments: {
        text: '12/01 は区役所に行く',
        speaker: 'owner',
        source: { kind: 'voice', client: 'claude-code' },
        lang: 'ja',
      },
    }),
  );
  const res = await call(store, rpc(2, 'tools/call', { name: 'recall', arguments: { query: '区役所' } }));
  const body = (await res.json()) as { result: { content: { text: string }[] } };
  const hits = JSON.parse(body.result.content[0]?.text ?? 'null') as {
    content: string;
    sources: { source: { kind: string } }[];
  }[];
  expect(hits[0]?.content).toBe('12/01 は区役所に行く');
  expect(hits[0]?.sources[0]?.source.kind).toBe('voice');
});
