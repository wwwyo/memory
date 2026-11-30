<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/seahorse-logo-dark.svg">
    <img src="assets/logo/seahorse-logo.svg" alt="seahorse" height="56">
  </picture>
</h1>

[![CI](https://github.com/wwwyo/seahorse/actions/workflows/ci.yml/badge.svg)](https://github.com/wwwyo/seahorse/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) · [日本語](docs/README.ja.md)

One long-term memory for every AI you use. Tell one assistant something once, and the others already know it, with the original words and where they came from.

> **Status: early scaffold.** Two MCP tools, one owner, not deployed. No accounts, consolidation or semantic search yet.

## How it remembers

- **Forever.** Every record is kept, append-only. There is no screen for browsing it; you talk to your AI.
- **Forgetting is overwriting.** Correct yourself the way you would with a person. The new memory replaces the old one in recall; the old words stay on record. No delete command, no folders.
- **Strength without rules.** Unused memories fade and memories that keep coming up stay strong, by one formula ([src/memory/strength.ts](src/memory/strength.ts)).
- **Grounded.** Every recalled memory comes with the original records it rests on, so a wrong recall can be checked and the source shown.
- **In your language.** Kept exactly as spoken. Nothing is translated.

## Connect

seahorse is a remote MCP server (Streamable HTTP, stateless) at `POST /mcp`, behind `Authorization: Bearer <SEAHORSE_TOKEN>`.

| Tool | What it does |
| --- | --- |
| `remember` | Keeps the words as spoken, with speaker and source. `supersedes` overwrites older memories. |
| `recall` | Returns matching memories, strongest first, each with its original records (`sources`). Recalling strengthens a memory. |

Mount it like any other MCP server: give the client the URL and the bearer token. In a client that takes a URL and headers, for example:

```json
{ "url": "https://<your-seahorse-host>/mcp", "headers": { "Authorization": "Bearer <SEAHORSE_TOKEN>" } }
```

seahorse does not depend on any one client; any MCP client that speaks Streamable HTTP and can send a bearer token works.

## Develop

```bash
mise install
pnpm install
cp .dev.vars.example .dev.vars   # set SEAHORSE_TOKEN
pnpm dev                         # http://localhost:8787/mcp
pnpm check                       # Biome lint + format check; pnpm format writes fixes
pnpm typecheck && pnpm test && pnpm build
```

## Deploying

Not done yet; the owner does it from their machine.

1. Choose a host name and add it to `wrangler.jsonc`: `"routes": [{ "pattern": "<host>", "custom_domain": true }]`.
2. `pnpm exec wrangler secret put SEAHORSE_TOKEN` (generate with `openssl rand -base64 32`).
3. `pnpm exec wrangler deploy`.
4. Give the same token to each MCP client (e.g. as its `SEAHORSE_TOKEN` secret).

| Secret | Where | Purpose |
| --- | --- | --- |
| `SEAHORSE_TOKEN` | `.dev.vars` locally, `wrangler secret put` in production | Bearer token MCP clients send. Unset means every request is refused. |

## License

[MIT](LICENSE). The logo's wordmark is outlined from [Inter](https://github.com/rsms/inter) under the [SIL Open Font License](assets/logo/OFL-Inter.txt).
