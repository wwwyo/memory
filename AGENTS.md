# memory

A long-term memory shared by every AI one person uses, served as an MCP server. The memory is a folder of Markdown files kept in Git: one fact per file, searched with `rg` together with the raw log, written only by dreaming, which a client runs through the CLI ([docs/adr/0002-markdown-memory.md](docs/adr/0002-markdown-memory.md), [docs/adr/0004-dreaming-run-by-the-client.md](docs/adr/0004-dreaming-run-by-the-client.md), [docs/adr/0008-dreaming-through-the-cli.md](docs/adr/0008-dreaming-through-the-cli.md)). It runs first on the owner's own machine (one process, stdio or 127.0.0.1 HTTP); a hosted version comes later ([docs/adr/0001-local-first.md](docs/adr/0001-local-first.md)). It is meant to be sold on its own, so it must not depend on any one client; every MCP client connects the same way. How to try it and where its one secret goes: [README.md](README.md).

## Story

A person who uses several AIs tells any of them something once, and every one of them already knows it.

Core actions:
- Talk to any of their AIs, which remembers what they say and recalls it when it matters — daily, many times
- Correct or change something they said before, in plain words — weekly
- Ask where something an AI remembered came from — occasionally

## Directory structure

```
memory/
├── src/
│   ├── local/
│   │   ├── main.ts       The way to run memory: CLI, MCP over stdio (default), `http` on 127.0.0.1, `log`, `notes`, `dream`
│   │   └── http.ts       Local Streamable HTTP: 127.0.0.1 only, checks Host, Origin and the token
│   ├── memory/
│   │   ├── memory.ts     The memory folder and its rules (the source of truth for them): read, edit, log, Git
│   │   ├── fact.ts       One fact per Markdown file: the head (kind, date, source, S, D, last_used) and body
│   │   ├── fsrs.ts       Strength: FSRS-4.5 retrievability, initial and review
│   │   └── rg.ts         ripgrep's arguments and output over facts/ (most-retrievable first) and the raw log
│   ├── dreaming/
│   │   ├── night.ts      A day's plan and applyNight: checks the whole plan, then writes facts and MEMORY.md
│   │   ├── plan.ts       The plan's schema, the instructions and a day's material for the client's model; source checks
│   │   ├── dream.ts      Status, begin, apply, abort: every undreamed day up to yesterday, or the documents of a file or folder the client names, one dream at a time (.night)
│   │   └── documents.ts  A file or folder's documents to import: Markdown and text, without hidden ones or what Git ignores
│   ├── mcp/server.ts     The MCP tools rg / read / edit and MEMORY.md as a resource (conversation only)
│   ├── http.ts           Routing and auth on web Request/Response, used by local HTTP
│   └── auth.ts           Constant-time bearer check (fails closed without a token)
├── integrations/
│   └── claude-code/      The Claude Code plugin: .mcp.json, hooks/ (hook.mjs), skills/dream, server/memory.mjs
│                         (a bundle of src/ and its THIRD-PARTY-NOTICES.md, made by `bun run build:plugin`;
│                         never edit them by hand)
├── .claude-plugin/       marketplace.json, so the plugin installs from this repository
├── scripts/              build-plugin.mjs: builds the plugin's server and its license notices
├── test/                 Vitest in Node; the memory runs in a temp folder, the CLI is spawned over stdio
├── assets/logo/          Logo, symbol and wordmark SVGs (light and dark)
└── docs/                 Shared documents (README.ja.md, adr/)
```

## Setup

Tools are managed with mise.

```bash
mise install
bun install
bun run start                   # stdio against ~/.memory (MEMORY_DIR or --dir to move it)
bun run start:http              # 127.0.0.1:8791/mcp; needs MEMORY_TOKEN, which the owner sets
bun run check                   # Biome lint + format check; bun run format writes fixes
bun run typecheck
bun run test
bun run build:plugin            # rebuild integrations/claude-code/server/ from src/ (scripts/build-plugin.mjs)
```

- `src/` runs on plain Node with type stripping (no build), so only erasable TypeScript (`erasableSyntaxOnly`): no enums, namespaces or parameter properties.
- In stdio mode stdout is the MCP protocol: write logs to stderr only.
- Bun installs the packages and runs the scripts; `memory` itself, the tests and the plugin's server run on Node. Always `bun run test`: `bun test` is Bun's own runner.
- Dependencies are exact-pinned with a 7-day cooldown (`exact`, `minimumReleaseAge` in `bunfig.toml`). Only esbuild may run install scripts (`trustedDependencies` in `package.json`).
- The memory needs Git on the machine for its history; without it `memory` runs and keeps no history.
- Biome skips Markdown and YAML.

## Rules

- **Keep the memory rules intact.** They live in `src/memory/memory.ts`: keep everything (the raw log is append-only, nothing is deleted), forget only by overwriting, strength by FSRS (a search is not a use, a read is a weak use graded Hard, a reply relying on a fact is a strong use graded Good, a correction is Again), every fact points to its raw log lines or to a document the owner brought in with `memory dream begin --import <origin> --from <path>` (`import:<origin>/<path in the folder>`, where it lives; the memory keeps no copy and dreams it again only when its text changes; such a fact has no date and is semantic or procedural, and what the owner says in conversation outweighs it), never translate, every fact is one of three kinds (semantic, episodic, procedural; no other kind and no tags), and facts hold only what is particular to the owner and those around them, never general knowledge a model already has. Facts are written only by dreaming, never by a conversation tool. Dreaming is defined in `memory` and run by the client: the client decides when, its own model judges, and `memory` checks the plan against the day's raw log or the imported document and applies it (`memory dream apply`); `memory` never starts a model or a schedule itself. The conversation tools are `rg` (facts and what was said in the raw log), `read` and `edit` (MEMORY.md only), with no semantic search; dreaming is not on MCP but in the CLI, `memory dream status|begin|apply|abort`, so no conversation carries it; the one resource is MEMORY.md, the only note always in context. MEMORY.md holds at most 8,000 characters; the limit is the memory's, not the client's. No persona or behavior files: those belong to the client. A change to any of them is a product decision for the owner, not a refactor.
- **Know only this repository.** Docs describe what `memory` is and how to run it. Do not describe or link to other repositories or business matters, or to any particular client outside the parts about its `integrations/` packaging; those may point here, never the other way.
- **No dependency on any one client.** Nothing client-specific in `src/`, tool names or descriptions. The one exception is `integrations/<client>/`: thin packaging for one client, which reaches `memory` only through its CLI and MCP and holds none of the memory's rules. After changing `src/`, run `bun run build:plugin` and commit the bundle (CI checks it).
- **No UI.** Clients reach memory only through MCP.
- **Never handle secret values.** Only names and places (`MEMORY_TOKEN` in the owner's shell).
- **Local first.** Every feature works in the local process; a hosted version comes later, on the same memory. Nothing published, deployed or put on a domain by agents: deploys, domains and cloud resources are created by the owner, and agents write the steps.
- **Keep the local server's checks.** It listens on 127.0.0.1 only, refuses other Host names and any `Origin`, and refuses HTTP without a token. The default folder is 0700 and every file `memory` writes is 0600.
- Docs are English-first (it is sold internationally). Keep `docs/README.ja.md` in sync with `README.md` in the same change.

## Tech stack

- TypeScript on Node (22.18+, Node 26 pinned; type stripping, `node:fs`, `node:http`), Git for the memory's history
- MCP: `@modelcontextprotocol/sdk` (stdio; Streamable HTTP, stateless, JSON responses), input schemas in zod
- Biome (lint and format), Vitest

## Skills

- The MCP SDK API: read `node_modules/@modelcontextprotocol/sdk/` for the pinned version, not memory
