# 0003: USER.md and MEMORY.md as resources, no persona in the memory

Status: accepted (2026-12-02). Changes the always-in-context files of [0002](0002-markdown-memory.md). `USER.md` is folded into `MEMORY.md` by [0006](0006-one-note-and-raw-log-search.md).

## Context

0002 kept four files always in context: `SOUL.md` (who the assistant is), `USER.md`, `AGENTS.md` (how to use the memory) and `MEMORY.md`. Asking for them was left to the MCP instructions ("read these four at the start"), so nothing put them in front of the AI unless it chose to read them.

Who an assistant is and how it behaves differ by client: one person may use several AIs, each with its own character. A memory shared by all of them should hold what is true of the owner, not one assistant's persona. And a client should be able to load the memory's notes without treating them specially, the same way it loads anything else that must always be in context.

## Decision

- `SOUL.md` and `AGENTS.md` leave the memory. A client keeps its own persona and behavior. How to use the memory is the server's MCP instructions.
- `USER.md` and `MEMORY.md` stay, and are offered as MCP resources (`seahorse:///USER.md`, `seahorse:///MEMORY.md`), so a client that loads resources at the start of a conversation gets them without a tool call. `read` and `edit` still reach them.
- `USER.md` keeps its limit of 4,000 characters. Limits on what is always in context are the memory's to set; a client loads what it is given.
- seahorse does not read, edit or create `SOUL.md` or `AGENTS.md`, and never deletes a file from the memory folder. An owner whose folder still holds them from an earlier version deletes them by hand.

## Consequences

- MCP clients differ in whether they load resources by themselves. The instructions still ask the AI to read both notes when they are not in context.
- An owner who wrote a persona into `SOUL.md` moves it to their client by hand before deleting the file.
