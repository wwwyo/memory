# 0005: How a use is counted, and the Claude Code plugin

Status: accepted (2026-12-02). Builds on [0004](0004-dreaming-run-by-the-client.md).

## Context

FSRS needs to know when a fact was used. Until now the only use was the plan's `used`, the dreaming model's judgment, and how to count a use was left open. The owner decided: a fact that only came up in a search does not count, a fact an AI read counts weakly, and only a fact that dreaming judges a reply actually relied on counts strongly.

0004 made dreaming the client's to run. The owner also asked for seahorse to be handed over as one plugin with its MCP server, hooks and a skill, so a client gets the whole thing in one install.

## Decision

- **Three kinds of use.**
  - A search (`rg`) is not a use, even though the raw log records which facts matched.
  - A read is a weak use. `dream_apply` finds the facts read that day in the raw log, with no judgment, and grades them Hard.
  - A reply relying on a fact is a strong use. That needs judgment, so it stays the plan's `used`, graded Good. The instructions now say a fact only searched or read is not `used`.
  - A correction is Again, as before. A fact gets one grade a day: correction over strong use over weak use.
- **Replies go into the raw log.** Judging what a reply relied on needs the reply, so a client logs both sides of the conversation (`seahorse log`).
- **`seahorse status`** prints `dream_status` for a client that decides when to dream outside MCP. The status now also says where its session count starts (`since`).
- **The Claude Code plugin lives in `integrations/claude-code/`**, the one place client-specific code is allowed. `src/` stays client-free; the plugin reaches seahorse only through its CLI and MCP.
  - The MCP server is a bundle of `src/` (`server/seahorse.mjs`, made by `bun run build:plugin` and committed). An installed plugin is copied on its own and gets no dependencies, so it cannot run `src/` directly. Next to it, `THIRD-PARTY-NOTICES.md` carries the licenses of the packages bundled in. CI rebuilds both and fails if they differ.
  - Hooks: session start loads `USER.md` and `MEMORY.md` (since [0006](0006-one-note-and-raw-log-search.md), `MEMORY.md` alone) into context and starts dreaming when it is due; each prompt and each reply are appended to the raw log.
  - The client's rule for when it is due: 24 hours and 5 sessions since the last dream, no dream running, and a day waiting. These defaults come from the owner's earlier choice, and environment variables can change them.
  - It dreams with Claude Code run headless on the owner's subscription: no API key variables, no tools but the dream tools, none of the owner's settings, plugins or hooks, and a marker variable so the hooks do nothing inside it.
  - A `dream` skill dreams by hand.
- `.claude-plugin/marketplace.json` at the root makes the repository installable as a marketplace.

## Consequences

- A fact that is read often but never relied on still grows slowly, and so ranks above facts nobody reads.
- A fact read on a day that has no dream yet is graded when that day is dreamed, not before.
- The repository now holds a generated file of about 1.4 MB. Biome and CodeQL skip it; the source is `src/`.
- Other clients can get their own `integrations/<client>/` the same way.
