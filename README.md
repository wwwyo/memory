<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/memory-logo-dark.svg">
    <img src="assets/logo/memory-logo.svg" alt="memory" height="71">
  </picture>
</h1>

[![CI](https://github.com/wwwyo/memory/actions/workflows/ci.yml/badge.svg)](https://github.com/wwwyo/memory/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) · [日本語](docs/README.ja.md)

One long-term memory for every AI you use. Tell one assistant something once, and the others already know it, with the original words and where they came from.

> **Status: early.** Runs on your own machine as one local MCP server over one folder of Markdown files kept in Git. Three tools and one resource for conversations, a CLI for dreaming, one owner. Dreaming is run by your client, whose own model judges each day. A Claude Code plugin is included. A hosted version comes later.

## How it remembers

- **Plain files you own.** Facts are Markdown, one fact per file, in one flat folder. Read them, grep them, back them up. Git keeps every earlier version.
- **Forever.** The raw log of conversation and tool calls is append-only. Nothing is deleted. There is no screen for browsing it; you talk to your AI.
- **Searched like code.** Your AI searches with `rg`, ripgrep's arguments and output, rephrasing as it goes: the facts first, most-retrievable first, then what was said in the raw log, newest day first. The path tells them apart (`facts/…` or `log/…`). No embeddings, no semantic search.
- **Written while you sleep.** During the day only the raw log grows. Later, dreaming turns each past day into facts: it adds them, overwrites the ones you corrected, and rewrites `MEMORY.md`. Your client decides when to dream, since only it knows where the memory is used.
- **Three kinds, no tags.** Every fact is semantic (what is true of you and the people, projects, decisions and likes around you), episodic (what happened on a day) or procedural (how something is done), and nothing else; anything else is refused. Facts about you are semantic. Names are in the text, so search finds them without tags.
- **Only what is yours.** A model already knows the general things. Facts hold only what is particular to you and those around you, both when they are written and when episodes are folded into a semantic fact.
- **Forgetting is overwriting.** Correct yourself the way you would with a person. The fact is rewritten in place; Git keeps what it said before. No delete command.
- **Strength from FSRS.** A fact a reply relied on without correction gets stronger (Good), one an AI only read a little stronger (Hard), and a corrected one weaker (Again). A fact that only came up in a search is not a use, and an unused one is kept but sinks in the ranking. Something you ask it not to forget starts strong (Easy). See [src/memory/fsrs.ts](src/memory/fsrs.ts).
- **Grounded and in your language.** Every fact points to the raw log lines it came from, kept exactly as said. Nothing is translated.

## The memory folder

`~/.memory` by default (set `MEMORY_DIR` or pass `--dir <path>` to move it). The folder is readable by you only, and every file in it too.

| Path | What it holds | Who writes it |
| --- | --- | --- |
| `MEMORY.md` | What your AIs should always know about you, the most important points and a table of contents, at most 8,000 characters. The one note always in context: an MCP resource to load at the start of each conversation, read before searching. | Rewritten when it dreams; your AI may `edit` it |
| `facts/*.md` | One fact per file: its kind, date, sources, `S`, `D`, last used, then the fact. | Dreaming only |
| `log/<day>.jsonl` | The raw log: conversation, every tool call, every read of a resource and every session a client starts, one JSON line each. Append-only. | `memory` and `memory log` |
| `night.json` | The last day dreaming has turned into facts, and when. | Dreaming |

A folder from an earlier version that still has `USER.md` gets its text moved into `MEMORY.md` on start (under "About the owner (from USER.md)"), and Git keeps the old file. Facts from before kinds lose their `about` tags and become `semantic` on start, every other line as it was; a tagged name the text does not mention is added to the text, so search still finds it, and Git keeps them as they were (if Git cannot, they wait for the next start).

A fact file:

```markdown
---
kind: semantic
date: 2026-12-02
source: [log/2026-12-02.jsonl#L14]
S: 3.7145
D: 5.1618
last_used: 2026-12-02
---
The owner waters the tomatoes every morning.
```

## Run it on your machine

You need Node 22.18 or later, Bun to install the packages (the repository pins Node 26 and Bun with mise) and Git. Nothing is built; Node runs the TypeScript directly.

```bash
git clone https://github.com/wwwyo/memory.git
cd memory
bun install
```

### Mount it over stdio (recommended)

Most MCP clients start a local server themselves. Give the client this command, with the absolute path to your clone:

```json
{
  "mcpServers": {
    "memory": {
      "command": "node",
      "args": ["/absolute/path/to/memory/src/local/main.ts"]
    }
  }
}
```

Every client gets its own `memory` process, and all of them share the one folder, so what one AI keeps the others can find. Over stdio there is no token: only the client that started the process can talk to it.

### Or as a Claude Code plugin

[integrations/claude-code](integrations/claude-code) packages `memory` for Claude Code, with no clone and no install:

```
/plugin marketplace add wwwyo/memory
/plugin install memory@memory
```

It brings the MCP server (bundled into one file), hooks and a skill:

- **Session start:** puts `MEMORY.md` in the conversation's context, and starts dreaming in the background when it is due: at least 24 hours since the last dream, at least 5 sessions since then, and no dream running. It dreams with Claude Code itself run headless (`claude -p`), signed in the way it already is, so it uses your own subscription: `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are removed from its environment, and it runs with no tools at all and none of your settings, plugins, hooks or MCP servers: it reads each day and answers with a plan in the plan's JSON Schema, which the hook applies with `memory dream apply`. A plan the memory refuses is judged once more with the reason, then given up, and its day waits. Its messages go to a file next to the memory folder (`~/.memory-dream.log` by default).
- **Each prompt and each reply:** appended to the raw log, so dreaming can tell which facts a reply relied on.
- **`/memory:dream`:** dream now, in the current session, with `memory dream` run through Bash (the one command it may run without asking; writing the plan to a file may ask).

Settings come from the environment Claude Code runs in, all optional: `MEMORY_DIR` (the memory folder), `MEMORY_LOG=off` (the client keeps the conversation in the raw log itself with `memory log`, so the hooks leave it out), `MEMORY_DREAM=off` (never dream in the background), `MEMORY_DREAM_HOURS` and `MEMORY_DREAM_SESSIONS` (when it is due), and `MEMORY_CLAUDE` (the `claude` command, as an absolute path if needed).

### Or over HTTP on 127.0.0.1

For a client that takes a URL instead of a command:

```bash
export MEMORY_TOKEN=...           # you choose it, e.g. openssl rand -base64 32
bun run start:http                # http://127.0.0.1:8791/mcp (--port to change)
```

```json
{ "url": "http://127.0.0.1:8791/mcp", "headers": { "Authorization": "Bearer <MEMORY_TOKEN>" } }
```

It listens on 127.0.0.1 only, and refuses any request without the token, with another host name, or sent from a web page (an `Origin` header). Without `MEMORY_TOKEN` it does not start.

### Add conversation to the raw log

The tools record their own calls. To give dreaming the conversation too, a client pipes it in, one JSON object per line:

```bash
echo '{"speaker":"owner","text":"I water the tomatoes every morning","client":"my-client"}' \
  | node /absolute/path/to/memory/src/local/main.ts log
```

Each line is appended as said, with the time; `memory` prints where it went (`log/<day>.jsonl#L<n>`). If any line is malformed, nothing is appended.

### Dream

Dreaming reads each day of raw log not dreamed yet, up to yesterday, and writes facts. Today's log waits for a later dream. `memory` defines how to dream and checks the result; it does not start a model or run on a schedule. Your client runs it, when it decides to, with its own model, through the CLI. Dreaming is not part of a conversation, so it is not an MCP tool: a client does not carry it into every conversation. Below, `memory` stands for `node /absolute/path/to/memory/src/local/main.ts`.

1. `memory dream status` says when the memory last dreamed, how many sessions have started since (each MCP connection a client makes is one session), which past days are waiting, and whether another dream is running. Your client decides from this whether to dream now, for example once a day after enough use.
2. `memory dream begin` holds the dream and prints the oldest waiting day: a token, the instructions, and the day's material (the raw log with the line references to cite, `MEMORY.md` and the facts). With `--json` it prints one JSON object that also holds the plan's JSON Schema, for a client that asks its model for structured output.
3. Your client's model judges the day, and `memory dream apply --token <token>` takes its plan as JSON on stdin (or `--plan <file>`). `memory` checks the whole plan before writing anything: its shape, the fact names, and that every source is a line of that day's log. A refused plan changes nothing (exit 3, the reason on stderr; any other failure exits 1), and the client can fix it and apply again, or give up with `memory dream abort --token <token>`.
4. While days are waiting, it begins the next.

`memory notes` prints MEMORY.md, for a client that puts it in context before a conversation starts.

Only one dream runs at a time; a client that dies mid-dream holds it for an hour at most. What your client's model reads goes wherever that model runs.

## Tools

| Tool | What it does |
| --- | --- |
| `rg` | Searches with ripgrep's arguments (`["-i", "tomato"]`, `-l`, `-c`, `-C 2`, `-w`, `-g` and more) and prints ripgrep's output: facts first, most-retrievable first (`facts/<name>.md:…`), then what was said in the raw log, newest day first (`log/<day>.jsonl:<line>:…`, the line a fact cites). Tool calls in the raw log are not searched. Narrow with a path (`facts`, `log`) or a glob (`*.md`, `*.jsonl`). |
| `read` | Reads `MEMORY.md`, a fact, or raw log lines, numbered. |
| `edit` | Replaces text in `MEMORY.md`; an empty `old_string` appends. It stays within 8,000 characters. To keep something you said "don't forget", your AI appends it to `MEMORY.md` and dreaming turns it into a fact. |

| Resource | What it holds |
| --- | --- |
| `memory:///MEMORY.md` | `MEMORY.md`, whole. |

A client that can load MCP resources into every conversation should load it; the server's instructions also ask the AI to read it with `read` when it is not there. Who your assistant is and how it behaves are your client's to keep, not the memory's, so `memory` has no persona file. How to use the memory comes with the server as its MCP instructions.

`memory` does not depend on any one client; any MCP client works.

## Develop

```bash
mise install
bun install
bun run start                   # stdio, against ~/.memory
bun run check                   # Biome lint + format check; bun run format writes fixes
bun run typecheck && bun run test
bun run build:plugin            # rebuild the Claude Code plugin's bundled server and its license notices after changing src/
```

Why the memory is Markdown: [docs/adr/0002-markdown-memory.md](docs/adr/0002-markdown-memory.md). Why there is no persona file: [docs/adr/0003-notes-as-resources.md](docs/adr/0003-notes-as-resources.md). Why local comes first: [docs/adr/0001-local-first.md](docs/adr/0001-local-first.md). Why your client runs dreaming: [docs/adr/0004-dreaming-run-by-the-client.md](docs/adr/0004-dreaming-run-by-the-client.md), and why through the CLI: [docs/adr/0008-dreaming-through-the-cli.md](docs/adr/0008-dreaming-through-the-cli.md). How a use is counted, and the Claude Code plugin: [docs/adr/0005-uses-and-the-claude-code-plugin.md](docs/adr/0005-uses-and-the-claude-code-plugin.md). Why one note, and why `rg` searches the raw log: [docs/adr/0006-one-note-and-raw-log-search.md](docs/adr/0006-one-note-and-raw-log-search.md).

## Hosted (later)

A hosted version comes after the local one, built on the same Markdown memory. Nothing hosted exists yet.

| Secret | Where | Purpose |
| --- | --- | --- |
| `MEMORY_TOKEN` | Your shell, for local HTTP | Bearer token MCP clients send over HTTP. Unset means no HTTP access. Not used over stdio. |

## License

[MIT](LICENSE). The logo's wordmark is outlined from [Inter](https://github.com/rsms/inter) under the [SIL Open Font License](assets/logo/OFL-Inter.txt).
