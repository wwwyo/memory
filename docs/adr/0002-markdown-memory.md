# 0002: Markdown memory, searched with rg, written at night

Status: accepted (2026-12-02). Replaces the storage and the tools of [0001](0001-local-first.md); local first still holds. The always-in-context files are changed by [0003](0003-notes-as-resources.md) and [0006](0006-one-note-and-raw-log-search.md), who runs dreaming by [0004](0004-dreaming-run-by-the-client.md), what `rg` searches by [0006](0006-one-note-and-raw-log-search.md), and the fact's kinds and tags by [0007](0007-three-kinds-no-tags.md).

## Context

The first design kept every record and memory in SQLite and offered two tools, `remember` and `recall`. Strength came from one formula over use count and age, and relevance from a character-bigram matcher.

The owner's design for the memory keeps knowledge as plain Markdown that a person can read and Git can version. Agents search it the way they search code, and a nightly job does the writing the way sleep consolidates memory.

## Decision

- **Storage.** One folder (`~/.memory` by default) kept in Git. Facts are Markdown files in `facts/`, one fact per file, flat, with no kinds or folders. Each file starts with `about` tags (people, projects), the date, its sources, `S`, `D` and the last day it was used. The raw log (`log/<day>.jsonl`) is append-only.
- **Always in context.** `SOUL.md` (who the assistant is), `USER.md` (what it should always know about the owner, at most 4,000 characters, rewritten every night), `AGENTS.md` (how to use the memory; internal) and `MEMORY.md` (the most important points and a table of contents, read before searching).
- **Three MCP tools.** `rg` takes ripgrep's arguments and prints ripgrep's output, listing matching facts most-retrievable first. `read` reads the four files, a fact, or raw log lines. `edit` changes `SOUL.md`, `USER.md` and `MEMORY.md` only. No semantic search, no embeddings. "Don't forget this" is an `edit` that appends to `MEMORY.md`.
- **Writing facts happens only at night.** Dreaming, a job inside `memory` and not an MCP tool, finds use and corrections in the raw log, overwrites corrected facts, adds and merges facts, updates S and D, and rewrites `USER.md` and `MEMORY.md`. Nothing records use during the day except the raw log; every tool call is written there.
- **Strength is FSRS.** Retrievability R = (1 + 19/81 × days ÷ S)^−0.5. Used without correction is Good, corrected is Again (the file is overwritten), never used is left alone and only sinks in the ranking, "don't forget" starts at Easy. FSRS-4.5 weights; Again never raises S.
- **Spelling variants** are not the memory's job. A client that needs a dictionary keeps it itself.
- The earlier SQLite store, its two tools and the Cloudflare Worker adapter built on them are removed. A hosted version will be built on this design.

## Consequences

- The memory is files the owner can read, grep, edit by hand and back up with Git.
- `rg` is reimplemented in JavaScript over facts/ only: JavaScript regex syntax and a subset of options, so no external binary and no way to reach other files or run commands (`--pre`).
- Who judges and when dreaming runs: [0004](0004-dreaming-run-by-the-client.md). `applyNight` applies a day's decisions; `memory log` lets a client add conversation to the raw log.
- There is no hosted code. Hosting later needs storage for a folder per account, Git history, and the nightly job.
