// Optional local HTTP: a Streamable HTTP endpoint for clients that take a URL instead of starting a process.
// It listens on 127.0.0.1 only and checks the Host, the Origin and the bearer token on every request.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { handleRequest } from '../http.ts';
import { handleMcp } from '../mcp/server.ts';
import type { Memory } from '../memory/memory.ts';

const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 1024 * 1024;

export interface LocalHttpOptions {
  port: number;
  /** The bearer token clients send. Without one every request is refused. */
  token: string | undefined;
  memory: Memory;
  /** Called after a client starts a session. */
  onSession?: () => void;
}

export async function startHttp({ port, token, memory, onSession }: LocalHttpOptions): Promise<Server> {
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
        // Answer first, then drop the connection: the rest of the body is never read.
        res
          .writeHead(413, { 'Content-Type': 'text/plain', Connection: 'close' })
          .end('payload too large', () => req.destroy());
        return;
      }
      const request = new Request(`http://${HOST}:${actualPort}${req.url ?? '/'}`, {
        method: req.method,
        headers: toHeaders(req),
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
      });
      const response = await handleRequest(request, token, (mcp) => handleMcp(mcp, memory, { onSession }));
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

/** The body, or undefined once it passes the limit. The stream stays open so a 413 can still be sent. */
function readBody(req: IncomingMessage): Promise<Buffer | undefined> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk: Buffer) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        resolve(undefined);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!tooLarge) resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

function toHeaders(req: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) headers.append(name, v);
  }
  return headers;
}
