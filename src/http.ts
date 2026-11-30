// The HTTP surface, kept apart from index.ts so tests can hand in their own store.
import { isAuthorized } from './auth.ts';
import { handleMcp } from './mcp/server.ts';
import type { MemoryStore } from './memory/model.ts';

export async function handleRequest(
  request: Request,
  token: string | undefined,
  store: () => MemoryStore,
): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname !== '/mcp') return new Response('not found', { status: 404 });
  if (!(await isAuthorized(request.headers.get('Authorization'), token))) {
    return new Response('unauthorized', { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } });
  }
  return handleMcp(request, store());
}
