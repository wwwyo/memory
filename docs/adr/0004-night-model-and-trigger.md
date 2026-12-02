# 0004: The night's model, and when the night runs

Status: accepted (2026-12-02). Builds on [0002](0002-markdown-memory.md).

## Context

Dreaming needs judgment: reading a day of conversation and deciding which facts to add, which were corrected, and how `USER.md` and `MEMORY.md` change. 0002 left that judgment (`Dreamer`) unbuilt and nothing started the night. The owner decided that the judge is Claude on the owner's own subscription by default, with a model on the owner's machine as a choice. For when it runs, the owner first chose a fixed time, then replaced it with a condition: run once enough time and enough use have passed since the last dream.

## Decision

- **A swappable model.** `Model` takes instructions, the day's material and a JSON Schema, and answers with JSON. Two are built in, picked in `config.json` in the memory folder:
  - `claude-code` (default): the Claude Code CLI run headless (`claude -p --output-format json --json-schema ...`), signed in the way it already is on the machine. `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are removed from its environment, so it runs on the subscription and never switches to pay-per-use. It gets no tools (`--tools ""`), no MCP servers (`--strict-mcp-config`), none of the owner's settings (`--setting-sources ""`), no saved session, and an empty working folder.
  - `local`: an OpenAI-compatible chat completions API on this machine. The URL must be a loopback address and redirects are refused, so the memory does not leave the machine.
- **The model proposes, seahorse checks.** `modelDreamer` asks for a `NightPlan`, checks its shape and that every source is a line of that day's log, and `applyNight` checks the rest before writing anything. A plan that fails changes nothing.
- **Run when due.** The night is due when all hold:
  - at least 24 hours since the last dream (before any dream, since the first thing the memory recorded),
  - at least 5 sessions since then, where a session is one MCP connection from a client (logged as a `session` event when the client finishes initializing),
  - no other dream running (`.night`).

  Both numbers are `dreaming.after` in `config.json`. seahorse checks this each time a client starts a session, and when it is due starts `seahorse night --if-due` as a separate background process, which checks again under its own lock. No scheduler is installed on the machine.
- **One day at a time.** `seahorse night` dreams every day with a raw log after the last one done and before today, oldest first. `night.json` records the last day and when, written in the same lock and commit as that day's facts, so a day is not dreamed twice. A day that fails stops the run and is tried next time.
- No secrets in `config.json`: neither model needs a key.

## Consequences

- The default sends one day of log and the memory to Claude through the owner's own Claude Code. An owner who wants nothing to leave the machine picks `local`.
- A memory nobody uses does not dream: the night needs sessions to start it. `seahorse night` can always be run by hand.
- The background night inherits the client's environment. A client started without `claude` on its `PATH` needs `command` set to an absolute path.
- How a use of a fact is counted (and so how facts grow stronger) is not decided yet. For now the plan's `used` is the model's judgment; a counting method can replace it later without changing the night's shape.
- Very large memories are cut to the facts the day touched and then the most retrievable, up to a fixed size, in what the model reads.
