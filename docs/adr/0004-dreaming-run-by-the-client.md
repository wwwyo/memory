# 0004: Dreaming is run by the client

Status: accepted (2026-12-02); how a client runs it changed by [0008](0008-dreaming-through-the-cli.md). Builds on [0002](0002-markdown-memory.md), and changes who runs dreaming: it is no longer a job inside memory.

## Context

Dreaming needs judgment: reading a day of conversation and deciding which facts to add, which were corrected, and how `USER.md` and `MEMORY.md` change (one note, `MEMORY.md`, since [0006](0006-one-note-and-raw-log-search.md)). 0002 left that judgment unbuilt and nothing started it.

A first version had `memory` do both: start a model itself (Claude Code headless on the owner's subscription, or a local model) and decide when to run (24 hours and 5 sessions since the last dream). The owner turned that around: only the client knows where the memory is used, so the client should call dreaming. Dreaming can be defined in `memory`; the client runs it.

## Decision

- **`memory` defines dreaming; the client runs it.** `memory` holds the procedure, the instructions, each day's material, the checks and the writing. It never starts a model, a background process or a schedule.
- **Over MCP, like everything else.** A `dream` prompt gives the client's model the steps. Four tools carry them out:
  - `dream_status`: the materials for deciding when. When the memory last dreamed, how many sessions have started since (a session is one MCP connection, logged as a `session` event when the client finishes initializing), which past days of raw log are waiting, and whether another dream is running.
  - `dream_begin`: holds the dream and hands out the oldest waiting day, with a token, the instructions and that day's material.
  - `dream_apply`: takes the token and the plan. The tool's schema checks the plan's shape; `memory` checks that every source is a line of that day's log, and `applyNight` checks the rest before writing anything. A refused plan changes nothing, and the dream stays held so the client can fix it.
  - `dream_abort`: gives the dream up; its day stays waiting.
- **When is the client's call.** `memory` keeps only what that decision needs (the last dream, sessions since) and a lock.
- **One dream at a time.** `.night` holds the running dream's token and day from begin to apply or abort. It counts for an hour; after that a new dream may take over. It is never committed to the memory's history.
- **One day at a time.** Days with a raw log after the last one done and before today, oldest first. `night.json` records the last day and when, written in the same lock and commit as that day's facts, so a day is not dreamed twice or skipped.
- Dreaming calls are not conversation, so they are not kept in the raw log.

## Consequences

- No model setting, no API key and no scheduler in memory. The client brings the model, and with it decides where the memory's contents go while it judges.
- Facts are written by an MCP tool now, `dream_apply`, but only from a plan checked against the raw log; the conversation tools still cannot write facts.
- A memory whose clients never dream keeps its raw log and grows no facts.
- A client that dies mid-dream blocks dreaming for up to an hour.
- How a use of a fact is counted (and so how facts grow stronger) is not decided yet. For now the plan's `used` is the client model's judgment; a counting method can replace it later without changing the plan's shape.
- Very large memories are cut to the facts the day touched and then the most retrievable, up to a fixed size, in the day's material.
