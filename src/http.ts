// Routing and auth on web Request/Response, shared by the local HTTP server and the hosted adapter.
import { isAuthorized } from './auth.ts';

/** Only /mcp, only with the right bearer token; everything past that is the caller's MCP handler. */
export async function handleRequest(
  request: Request,
  token: string | undefined,
  mcp: (request: Request) => Promise<Response>,
): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname !== '/mcp') return new Response('not found', { status: 404 });
  if (!(await isAuthorized(request.headers.get('Authorization'), token))) {
    return new Response('unauthorized', { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } });
  }
  return mcp(request);
}
