// Hosted adapter: a Cloudflare Worker entry. Not the main way to run seahorse (that is src/local/).
// Only POST /mcp, behind a bearer token.
import { handleRequest } from '../http.ts';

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
    return handleRequest(request, secrets.SEAHORSE_TOKEN, () =>
      env.MEMORY_VAULT.get(env.MEMORY_VAULT.idFromName(OWNER)),
    );
  },
} satisfies ExportedHandler<Env>;
