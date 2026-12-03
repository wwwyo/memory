# 0006: One note always in context, and rg over the raw log too

Status: accepted (2026-12-03). Changes the always-in-context notes of [0003](0003-notes-as-resources.md) and the search of [0002](0002-markdown-memory.md).

## Context

The memory has three layers by how they are reached: what is always in context, the facts (searched and read), and the raw log (everything said, kept forever).

What was always in context was split in two: `USER.md` (what to always know about the owner, at most 4,000 characters) and `MEMORY.md` (the most important points and a table of contents). The line between them was hard to draw, both had to be loaded, kept and rewritten, and nothing was gained by keeping them apart.

`rg` searched `facts/` only. Something said but not yet dreamed into a fact (today, or a detail dreaming left out) could only be found by reading a whole day of raw log, so an AI looking for the owner's exact words missed them.

## Decision

- **One note: `MEMORY.md`.** It holds what to always know about the owner, the most important points and a table of contents. It is the only resource (`seahorse:///MEMORY.md`), the only file `edit` changes, the only note `seahorse notes` prints and dreaming rewrites, and what the Claude Code plugin loads at session start. `USER.md` is gone.
- **`MEMORY.md` holds at most 8,000 characters.** About what both notes held before (4,000 for `USER.md` and room for the points and the table of contents), and within what the plugin puts in context. Dreaming's plan may not exceed it. An `edit` that would leave it longer is refused, unless the edit makes it shorter, so a note that is already too long can still be cut. Details belong in facts.
- **An earlier folder's `USER.md` is moved, not lost.** On start, seahorse appends its text to `MEMORY.md` under "About the owner (from USER.md)" and removes `USER.md` in the same Git commit, so the history keeps the file as it was. A `USER.md` still as it started is removed without adding anything. A moved note may be over the limit; the next dream shortens it.
- **`rg` searches the raw log too.** Facts come first, most retrievable first, then `log/<day>.jsonl`, newest day first. In the raw log only what was said (message lines) is searched and shown; tool calls and sessions are not, so a search never finds the searches before it. The output stays ripgrep's, and the path says which a line is: `facts/<name>.md` is a fact, `log/<day>.jsonl:<n>` the raw log line a fact would cite as `log/<day>.jsonl#L<n>`. A path (`facts`, `log`, a file in either) or a glob (`*.md`, `*.jsonl`) narrows it.
- How a use is counted ([0005](0005-uses-and-the-claude-code-plugin.md)) does not change: a search is not a use, so a raw log line found by `rg` grades nothing.

## Consequences

- A client that loaded both resources now loads one. A client that sends a plan with `user` is refused by the schema; it puts that content in `memory`.
- A search can now return many raw log lines; the AI narrows with a path, a glob or `-m`.
- The raw log is searched as stored, one JSON object per line, so a pattern matches the JSON text (quotes and line breaks inside a message are escaped).
