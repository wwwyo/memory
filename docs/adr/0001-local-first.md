# 0001: Local first, hosted later

Status: accepted (2026-12-02). Storage and tools replaced by [0002](0002-markdown-memory.md), which also removed the Worker adapter; running locally first and hosting later still hold.

## Context

seahorse started as a Cloudflare Worker: one Durable Object per owner, reachable only after a deploy, a domain and a secret. Nobody could use it until all three existed, and a person who wants their memory on their own machine had no way to run it there.

The memory itself never depended on Cloudflare. `src/memory/` speaks plain SQLite through a small `Sql` interface, and `src/mcp/server.ts` only sees `MemoryStore`.

## Decision

- The main way to run seahorse is a local process on the owner's machine (`src/local/`): one SQLite file (`~/.seahorse/memory.db` by default), MCP over stdio, and optionally Streamable HTTP on 127.0.0.1 behind a token.
- Every client starts its own process over stdio and they all share the one file. WAL, a busy timeout and `BEGIN IMMEDIATE` transactions keep concurrent writers safe; a memory never lands without its record and evidence.
- The memory rules (`src/memory/model.ts`) and the two tools do not change.
- The Cloudflare Worker moves to `src/hosted/` as an adapter over the same store and the same HTTP handler. It stays buildable in CI but is not deployed and not documented as the way to run seahorse. `MemoryVault` and its migration are unchanged.

## Consequences

- Anyone can run seahorse with `pnpm install` and one command; no account, domain or secret is needed for stdio.
- Hosting later needs: accounts and one vault per account, a way to move a local file into a hosted vault (and back), and a decision on how the hosted service relates to this repository.
- The memory database is a plain file the owner owns and backs up.
