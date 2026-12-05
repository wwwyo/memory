<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/memory-logo-dark.svg">
    <img src="assets/logo/memory-logo.svg" alt="memory" height="71">
  </picture>
</h1>

[![CI](https://github.com/wwwyo/memory/actions/workflows/ci.yml/badge.svg)](https://github.com/wwwyo/memory/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) · [日本語](docs/README.ja.md)

One long-term memory for every AI you use. Tell one assistant something once, and the others already know it, in your own words and with where it came from.

> **Early.** It runs on your own machine, for one person, as a local MCP server. A hosted version comes later.

Say "I water the tomatoes every morning" to one AI. Later, dreaming turns that day into a fact in a folder you own:

```markdown
---
kind: semantic
date: 2026-12-02
source: [log/2026-12-02.jsonl#L14]
---
The owner waters the tomatoes every morning.
```

Any other AI connected to the same memory finds it with `rg tomato` and answers knowing it.

## QuickStart

In Claude Code, install the plugin. It brings the server, logs each conversation and dreams in the background:

```
/plugin marketplace add wwwyo/memory
/plugin install memory@memory
```

For any other MCP client, you need Node 22.18 or later, Bun and Git. Clone and install:

```bash
git clone https://github.com/wwwyo/memory.git
cd memory
bun install
```

Then give the client this server, with the absolute path to your clone:

```json
{ "mcpServers": { "memory": { "command": "node", "args": ["/absolute/path/to/memory/src/local/main.ts"] } } }
```

A client that takes a URL instead runs `bun run start:http` with `MEMORY_TOKEN` set in its shell, and sends that token as a Bearer header to `http://127.0.0.1:8791/mcp`.

Such a client also feeds its conversation to the raw log with `memory log` and runs dreaming with `memory dream`, its own model judging each day. `node src/local/main.ts --help` shows how.

To check it works, tell your AI something about you. It shows up in `~/.memory/log/`, and after the next dream in `~/.memory/facts/`.

## Features

- **Plain files you own 📁**: each fact is one Markdown file in `~/.memory`, and Git keeps every earlier version.
- **Nothing is lost 🗂️**: the raw log only grows, and correcting yourself rewrites the fact in place.
- **Grounded 🔗**: every fact points to the raw log lines it came from, in the language you said it.
- **What you rely on stays on top 📈**: facts your AIs use get stronger, and unused ones sink but are kept.
- **Any MCP client 🔌**: every client shares the one folder, so what one AI keeps, the others find.

## License

[MIT](LICENSE). The logo's wordmark is outlined from [Inter](https://github.com/rsms/inter) under the [SIL Open Font License](assets/logo/OFL-Inter.txt).
