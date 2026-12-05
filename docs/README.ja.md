<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/logo/memory-logo-dark.svg">
    <img src="../assets/logo/memory-logo.svg" alt="memory" height="71">
  </picture>
</h1>

[![CI](https://github.com/wwwyo/memory/actions/workflows/ci.yml/badge.svg)](https://github.com/wwwyo/memory/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](../LICENSE) · [English](../README.md)

使っているすべての AI に共通の、長く持つ記憶。ひとつの AI に一度話せば、ほかの AI も、元の言葉と出どころつきで知っている。

> **初期段階。** 自分のマシンで、1 人用のローカル MCP server として動く。ホスティング版は後で用意する。

ある AI に「毎朝トマトに水をやっている」と話す。あとで dreaming がその日を、自分の持つフォルダの事実に変える。

```markdown
---
kind: semantic
date: 2026-12-02
source: [log/2026-12-02.jsonl#L14]
---
毎朝トマトに水をやっている。
```

同じ記憶につないだほかの AI は `rg トマト` でこれを見つけ、知ったうえで答える。

## QuickStart

Claude Code では plugin を入れる。server がつながり、会話が記録され、dreaming が裏で動く。

```
/plugin marketplace add wwwyo/memory
/plugin install memory@memory
```

ほかの MCP クライアントでは、Node 22.18 以上、Bun、Git が要る。clone して入れる。

```bash
git clone https://github.com/wwwyo/memory.git
cd memory
bun install
```

クライアントに、clone した場所の絶対パスでこの server を渡す。

```json
{ "mcpServers": { "memory": { "command": "node", "args": ["/absolute/path/to/memory/src/local/main.ts"] } } }
```

URL で受け取るクライアントには、シェルに `MEMORY_TOKEN` を設定して `bun run start:http` を動かし、そのトークンを Bearer ヘッダーで `http://127.0.0.1:8791/mcp` に送らせる。

こうしたクライアントは、会話を `memory log` で生ログに渡し、`memory dream` で dreaming を動かす。1 日ずつの判断はクライアント自身のモデルがする。やり方は `node src/local/main.ts --help` に出る。

動いたかは、AI に自分のことを話して確かめる。`~/.memory/log/` に記録され、次の dreaming のあと `~/.memory/facts/` に事実ができる。

## Features

- **自分が持つただのファイル 📁**: 事実は `~/.memory` の Markdown 1 ファイルずつで、前の版は全部 Git が持つ。
- **何も失わない 🗂️**: 生ログは増えるだけで、言い直すと事実がその場で書き直される。
- **出どころつき 🔗**: どの事実も元になった生ログの行を指し、話した言語のまま持つ。
- **頼るものが上に来る 📈**: AI が使う事実は強まり、使わない事実は残したまま順位が下がる。
- **どの MCP クライアントでも 🔌**: どのクライアントも同じフォルダを使うので、ひとつの AI が覚えたことをほかの AI も見つける。

## License

[MIT](../LICENSE)。ロゴの文字は [Inter](https://github.com/rsms/inter) をアウトライン化したもので、[SIL Open Font License](../assets/logo/OFL-Inter.txt) に従う。
