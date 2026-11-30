<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/logo/seahorse-logo-dark.svg">
    <img src="../assets/logo/seahorse-logo.svg" alt="seahorse" height="56">
  </picture>
</h1>

[![CI](https://github.com/wwwyo/seahorse/actions/workflows/ci.yml/badge.svg)](https://github.com/wwwyo/seahorse/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](../LICENSE) · [English](../README.md)

使っているすべての AI に共通の、長く持つ記憶。ひとつの AI に一度話せば、ほかの AI も元の言葉と出どころつきで知っている。

英語版の [README](../README.md) が正本で、これはその日本語訳。

> **状態: 雛形。** MCP のツールが 2 つ、持ち主は 1 人、未デプロイ。アカウント・記憶の固め直し・意味での検索はまだ無い。

## 覚え方

- **永遠に持つ。** 記録は追記だけで、消さない。見るための画面は無く、AI に話しかけて使う。
- **忘れる＝上書き。** 人と話すときと同じように言い直せばよい。新しい記憶が古い記憶に代わって思い出され、古い言葉は記録に残る。削除の命令やフォルダは無い。
- **条件分岐なしで強さが変わる。** 使わない記憶は弱まり、何度も出る記憶は強いまま。1 本の式で決まる（[src/memory/strength.ts](../src/memory/strength.ts)）。
- **元の記録で確かめられる。** 思い出した記憶には元の記録が必ず付く。誤りを確かめられ、出どころを示せる。
- **話した言語のまま。** 話したとおりに持ち、翻訳しない。

## つなぐ

seahorse は `POST /mcp` の remote MCP server（Streamable HTTP、stateless）で、`Authorization: Bearer <SEAHORSE_TOKEN>` で守る。

| ツール | すること |
| --- | --- |
| `remember` | 話したとおりの言葉を、話した人と出どころつきで残す。`supersedes` で古い記憶を上書きする。 |
| `recall` | 合う記憶を強い順に、元の記録（`sources`）つきで返す。思い出すと記憶は強まる。 |

ほかの MCP server と同じように、client に URL と bearer token を渡してつなぐ。URL と header を受け取る client なら、たとえば:

```json
{ "url": "https://<your-seahorse-host>/mcp", "headers": { "Authorization": "Bearer <SEAHORSE_TOKEN>" } }
```

seahorse は特定の client に依存しない。Streamable HTTP を話し、bearer token を送れる MCP client なら何でもつながる。

## 開発

```bash
mise install
pnpm install
cp .dev.vars.example .dev.vars   # SEAHORSE_TOKEN を入れる
pnpm dev                         # http://localhost:8787/mcp
pnpm check                       # Biome の lint と format の検査。pnpm format で直す
pnpm typecheck && pnpm test && pnpm build
```

## デプロイ

まだしていない。持ち主が手元で行う。

1. ホスト名を決め、`wrangler.jsonc` に `"routes": [{ "pattern": "<host>", "custom_domain": true }]` を足す。
2. `pnpm exec wrangler secret put SEAHORSE_TOKEN`（値は `openssl rand -base64 32` などで作る）。
3. `pnpm exec wrangler deploy`。
4. 同じ token を各 MCP client に渡す（例: その client の secret `SEAHORSE_TOKEN`）。

| 秘密 | 置き場所 | 用途 |
| --- | --- | --- |
| `SEAHORSE_TOKEN` | 手元は `.dev.vars`、本番は `wrangler secret put` | MCP client が送る bearer token。未設定ならすべて断る。 |

## ライセンス

[MIT](../LICENSE)。ロゴのワードマークは [Inter](https://github.com/rsms/inter) の字形をアウトライン化したもので、[SIL Open Font License](../assets/logo/OFL-Inter.txt) に従う。
