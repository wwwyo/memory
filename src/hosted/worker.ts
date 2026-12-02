// Hosted adapter: a Cloudflare Worker entry. Not the main way to run seahorse (that is src/local/).
// It still serves the earlier remember/recall design on SQLite storage and is to be rebuilt on the
// Markdown memory before it is ever deployed (docs/adr/0002-markdown-memory.md).
import { handleRequest } from '../http.ts';
import { handleMcp } from './mcp.ts';

export { MemoryVault } from './vault.ts';

/** Secrets are set with `wrangler secret put`, so `wrangler types` cannot always see them. */
interface Secrets {
  SEAHORSE_TOKEN?: string;
}

/** Single owner for now: every request reaches the same vault. */
const OWNER = 'owner';

export default {
  fetch(request, env) {
    const secrets = env as Env & Secrets;
    return handleRequest(request, secrets.SEAHORSE_TOKEN, (mcp) =>
      handleMcp(mcp, env.MEMORY_VAULT.get(env.MEMORY_VAULT.idFromName(OWNER))),
    );
  },
} satisfies ExportedHandler<Env>;
