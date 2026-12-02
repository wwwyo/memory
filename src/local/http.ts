// Optional local HTTP: the same Streamable HTTP endpoint as the hosted adapter, for clients that take a URL.
// It listens on 127.0.0.1 only and checks the Host, the Origin and the bearer token on every request.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { handleRequest } from '../http.ts';
import type { MemoryStore } from '../memory/model.ts';

const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 1024 * 1024;

export interface LocalHttpOptions {
  port: number;
  /** The bearer token clients send. Without one every request is refused. */
  token: string | undefined;
  store: MemoryStore;
}

export async function startHttp({ port, token, store }: LocalHttpOptions): Promise<Server> {
  const server = createServer(async (req, res) => {
    const actualPort = (server.address() as AddressInfo).port;
    const refusal = refuse(req, actualPort);
    if (refusal) {
      res.writeHead(refusal.status, { 'Content-Type': 'text/plain' }).end(refusal.message);
      return;
    }
    try {
      const body = await readBody(req);
      if (body === undefined) {
        res.writeHead(413, { 'Content-Type': 'text/plain' }).end('payload too large');
        return;
      }
      const request = new Request(`http://${HOST}:${actualPort}${req.url ?? '/'}`, {
        method: req.method,
        headers: toHeaders(req),
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
      });
      const response = await handleRequest(request, token, () => store);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error('seahorse: request failed', error);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('internal error');
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => resolve());
  });
  return server;
}

/** Only this machine, by its own name, and never a web page (DNS rebinding, cross-site requests). */
function refuse(req: IncomingMessage, port: number): { status: number; message: string } | undefined {
  const allowedHosts = [`${HOST}:${port}`, `localhost:${port}`];
  if (!allowedHosts.includes(req.headers.host ?? '')) return { status: 403, message: 'forbidden host' };
  if (req.headers.origin !== undefined) return { status: 403, message: 'forbidden origin' };
  return undefined;
}

async function readBody(req: IncomingMessage): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) return undefined;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

function toHeaders(req: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) headers.append(name, v);
  }
  return headers;
}
