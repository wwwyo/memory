<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/seahorse-logo-dark.svg">
    <img src="assets/logo/seahorse-logo.svg" alt="seahorse" height="56">
  </picture>
</h1>

[![CI](https://github.com/wwwyo/seahorse/actions/workflows/ci.yml/badge.svg)](https://github.com/wwwyo/seahorse/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) · [日本語](docs/README.ja.md)

One long-term memory for every AI you use. Tell one assistant something once, and the others already know it, with the original words and where they came from.

> **Status: early.** Runs on your own machine as one local MCP server with one SQLite file. Two tools, one owner. No consolidation or semantic search yet. A hosted version comes later.

## How it remembers

- **Forever.** Every record is kept, append-only. There is no screen for browsing it; you talk to your AI.
- **Forgetting is overwriting.** Correct yourself the way you would with a person. The new memory replaces the old one in recall; the old words stay on record. No delete command, no folders.
- **Strength without rules.** Unused memories fade and memories that keep coming up stay strong, by one formula ([src/memory/strength.ts](src/memory/strength.ts)).
- **Grounded.** Every recalled memory comes with the original records it rests on, so a wrong recall can be checked and the source shown.
- **In your language.** Kept exactly as spoken. Nothing is translated.

## Run it on your machine

You need Node 22.18 or later (the repository pins Node 26 with mise). Nothing is built; Node runs the TypeScript directly.

```bash
git clone https://github.com/wwwyo/seahorse.git
cd seahorse
pnpm install
```

Your memory lives in one file, `~/.seahorse/memory.db` by default (set `SEAHORSE_DB` or pass `--db <path>` to move it). The default folder, the file and its WAL files are readable by you only. To back it up while clients are running, let SQLite write a consistent copy (recent writes may still sit in `memory.db-wal`, so copying `memory.db` alone can miss them):

```bash
sqlite3 ~/.seahorse/memory.db ".backup '$HOME/seahorse-backup.db'"
```

Or stop every client first and copy `memory.db` together with any `memory.db-wal` next to it.

### Mount it over stdio (recommended)

Most MCP clients start a local server themselves. Give the client this command, with the absolute path to your clone:

```json
{
  "mcpServers": {
    "seahorse": {
      "command": "node",
      "args": ["/absolute/path/to/seahorse/src/local/main.ts"]
    }
  }
}
```

Every client gets its own seahorse process, and all of them share the one file, so what you tell one AI the others can recall. Over stdio there is no token: only the client that started the process can talk to it.

### Or over HTTP on 127.0.0.1

For a client that takes a URL instead of a command:

```bash
export SEAHORSE_TOKEN=...          # you choose it, e.g. openssl rand -base64 32
pnpm start:http                    # http://127.0.0.1:8791/mcp (--port to change)
```

```json
{ "url": "http://127.0.0.1:8791/mcp", "headers": { "Authorization": "Bearer <SEAHORSE_TOKEN>" } }
```

It listens on 127.0.0.1 only, and refuses any request without the token, with another host name, or sent from a web page (an `Origin` header). Without `SEAHORSE_TOKEN` it does not start.

## Tools

| Tool | What it does |
| --- | --- |
| `remember` | Keeps the words as spoken, with speaker and source. `supersedes` overwrites older memories. |
| `recall` | Returns matching memories, strongest first, each with its original records (`sources`). Recalling strengthens a memory. |

The tools are the same over stdio, local HTTP and the hosted adapter. seahorse does not depend on any one client; any MCP client works.

## Develop

```bash
mise install
pnpm install
pnpm start                       # stdio, against ~/.seahorse/memory.db
pnpm check                       # Biome lint + format check; pnpm format writes fixes
pnpm typecheck && pnpm test && pnpm build
```

## Hosted (later)

`src/hosted/` keeps a Cloudflare Worker adapter: the same tools at `POST /mcp`, with one Durable Object holding the owner's SQLite storage. It is not deployed and not the way to run seahorse today; it stays so the shared code keeps building for it (`pnpm build` bundles it, `pnpm hosted:dev` runs it). A hosted service still needs accounts, one vault per account, and a way to move a local file into it. Why local comes first: [docs/adr/0001-local-first.md](docs/adr/0001-local-first.md).

| Secret | Where | Purpose |
| --- | --- | --- |
| `SEAHORSE_TOKEN` | Your shell for local HTTP; `.dev.vars` for `pnpm hosted:dev` | Bearer token MCP clients send over HTTP. Unset means no HTTP access. Not used over stdio. |

## License

[MIT](LICENSE). The logo's wordmark is outlined from [Inter](https://github.com/rsms/inter) under the [SIL Open Font License](assets/logo/OFL-Inter.txt).
