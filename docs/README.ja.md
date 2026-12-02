<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/logo/seahorse-logo-dark.svg">
    <img src="../assets/logo/seahorse-logo.svg" alt="seahorse" height="56">
  </picture>
</h1>

[![CI](https://github.com/wwwyo/seahorse/actions/workflows/ci.yml/badge.svg)](https://github.com/wwwyo/seahorse/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](../LICENSE) · [English](../README.md)

使っているすべての AI に共通の、長く持つ記憶。ひとつの AI に一度話せば、ほかの AI も元の言葉と出どころつきで知っている。

英語版の [README](../README.md) が正本で、これはその日本語訳。

> **状態: 初期。** 自分のマシンで、ローカルの MCP server 1 つと SQLite のファイル 1 つで動く。ツールは 2 つ、持ち主は 1 人。記憶の固め直しや意味での検索はまだ無い。ホスティング版は後で用意する。

## 覚え方

- **永遠に持つ。** 記録は追記だけで、消さない。見るための画面は無く、AI に話しかけて使う。
- **忘れる＝上書き。** 人と話すときと同じように言い直せばよい。新しい記憶が古い記憶に代わって思い出され、古い言葉は記録に残る。削除の命令やフォルダは無い。
- **条件分岐なしで強さが変わる。** 使わない記憶は弱まり、何度も出る記憶は強いまま。1 本の式で決まる（[src/memory/strength.ts](../src/memory/strength.ts)）。
- **元の記録で確かめられる。** 思い出した記憶には元の記録が必ず付く。誤りを確かめられ、出どころを示せる。
- **話した言語のまま。** 話したとおりに持ち、翻訳しない。

## 自分のマシンで動かす

Node 22.18 以上が要る（repo は mise で Node 26 に固定している）。ビルドは無く、Node が TypeScript をそのまま動かす。

```bash
git clone https://github.com/wwwyo/seahorse.git
cd seahorse
pnpm install
```

記憶はファイル 1 つに入る。既定は `~/.seahorse/memory.db`（`SEAHORSE_DB` か `--db <path>` で変えられる）。既定のフォルダ、ファイル、その WAL のファイルは本人だけが読める。client が動いている間にバックアップするときは、SQLite に整った写しを作らせる（新しい書き込みは `memory.db-wal` にまだ残っていることがあり、`memory.db` だけを写すと抜けうる）:

```bash
sqlite3 ~/.seahorse/memory.db ".backup '$HOME/seahorse-backup.db'"
```

または client をすべて止めてから、`memory.db` を隣の `memory.db-wal`（あれば）と一緒に写す。

### stdio でつなぐ（おすすめ）

たいていの MCP client はローカルの server を自分で起動する。client にこのコマンドを渡す（clone した場所の絶対パスで）:

```json
{
  "mcpServers": {
    "seahorse": {
      "command": "node",
      "args": ["/absolute/path/to/seahorse/src/local/main.ts"]
    }
  }
}
```

client ごとに seahorse のプロセスが 1 つ立ち、どれも同じファイルを使う。だからひとつの AI に話したことを、ほかの AI も思い出せる。stdio に token は無い。プロセスを起動した client だけが話せる。

### 127.0.0.1 の HTTP でつなぐ

コマンドではなく URL を受け取る client 向け:

```bash
export SEAHORSE_TOKEN=...          # 自分で決める。例: openssl rand -base64 32
pnpm start:http                    # http://127.0.0.1:8791/mcp（--port で変える）
```

```json
{ "url": "http://127.0.0.1:8791/mcp", "headers": { "Authorization": "Bearer <SEAHORSE_TOKEN>" } }
```

127.0.0.1 でだけ待ち受け、token の無い要求、別のホスト名への要求、Web ページから送られた要求（`Origin` ヘッダーつき）は断る。`SEAHORSE_TOKEN` が無ければ起動しない。

## ツール

| ツール | すること |
| --- | --- |
| `remember` | 話したとおりの言葉を、話した人と出どころつきで残す。`supersedes` で古い記憶を上書きする。 |
| `recall` | 合う記憶を強い順に、元の記録（`sources`）つきで返す。思い出すと記憶は強まる。 |

ツールは stdio・ローカルの HTTP・ホスティング用の adapter で同じ。seahorse は特定の client に依存せず、どの MCP client でもつながる。

## 開発

```bash
mise install
pnpm install
pnpm start                       # stdio。~/.seahorse/memory.db を使う
pnpm check                       # Biome の lint と format の検査。pnpm format で直す
pnpm typecheck && pnpm test && pnpm build
```

## ホスティング（後で）

`src/hosted/` に Cloudflare Worker の adapter を残している。同じツールを `POST /mcp` で出し、Durable Object 1 つが持ち主の SQLite を持つ。デプロイしておらず、いま seahorse を動かす方法でもない。共通のコードがこの形でも組めることを保つために置いている（`pnpm build` で bundle、`pnpm hosted:dev` で起動）。ホスティングのサービスにするには、アカウント、アカウントごとの vault、ローカルのファイルを移す手段が要る。ローカルを先にした理由: [docs/adr/0001-local-first.md](adr/0001-local-first.md)。

| 秘密 | 置き場所 | 用途 |
| --- | --- | --- |
| `SEAHORSE_TOKEN` | ローカルの HTTP では自分のシェル、`pnpm hosted:dev` では `.dev.vars` | HTTP で MCP client が送る bearer token。未設定なら HTTP では入れない。stdio では使わない。 |

## ライセンス

[MIT](../LICENSE)。ロゴのワードマークは [Inter](https://github.com/rsms/inter) の字形をアウトライン化したもので、[SIL Open Font License](../assets/logo/OFL-Inter.txt) に従う。
