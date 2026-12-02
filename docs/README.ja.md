<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/logo/seahorse-logo-dark.svg">
    <img src="../assets/logo/seahorse-logo.svg" alt="seahorse" height="56">
  </picture>
</h1>

[![CI](https://github.com/wwwyo/seahorse/actions/workflows/ci.yml/badge.svg)](https://github.com/wwwyo/seahorse/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](../LICENSE) · [English](../README.md)

使っているすべての AI に共通の、長く持つ記憶。ひとつの AI に一度話せば、ほかの AI も元の言葉と出どころつきで知っている。

英語版の [README](../README.md) が正本で、これはその日本語訳。

> **状態: 初期。** 自分のマシンで、ローカルの MCP server 1 つと、Git で履歴を持つ Markdown のフォルダ 1 つで動く。ツールは 3 つ、resource は 2 つ、持ち主は 1 人。夜のジョブは条件がそろうと動き、1 日ずつモデルに判断させる。事実が「使われた」をどう数えるかはまだ決めていない。ホスティング版は後で用意する。

## 覚え方

- **自分が持つただのファイル。** 事実は Markdown で、1 ファイルに 1 つ、平らな 1 つのフォルダに置く。読める、grep できる、バックアップできる。前の版は全部 Git が持つ。
- **永遠に持つ。** 会話とツールの呼び出しの生ログは追記だけで、何も消さない。見るための画面は無く、AI に話しかけて使う。
- **コードのように探す。** AI は `rg`（ripgrep と同じ引数と出力）で事実を探し、言い換えながら何度も探す。当たった事実は思い出しやすい順に並ぶ。埋め込みや意味での検索は使わない。
- **寝ているあいだに書く。** 昼に増えるのは生ログだけ。夜に dreaming がその日を事実にする。事実を足し、訂正されたものを上書きし、`USER.md` と `MEMORY.md` を書き直す。
- **忘れる＝上書き。** 人と話すときと同じように言い直せばよい。事実はその場で書き直され、前の中身は Git に残る。削除の命令は無い。
- **強さは FSRS。** 使って訂正されなかった事実は強まり（Good）、訂正されたものは弱まり（Again）、使わない事実は残したまま順位だけ下がる。「忘れないで」は最初から強い（Easy）。[src/memory/fsrs.ts](../src/memory/fsrs.ts) を参照。
- **出どころつきで、話した言語のまま。** どの事実も元になった生ログの行を指し、言った通りに持つ。翻訳しない。

## 記憶のフォルダ

既定は `~/.seahorse`（`SEAHORSE_DIR` か `--dir <path>` で変えられる）。フォルダも中のファイルも自分だけが読める。

| 場所 | 中身 | 書くもの |
| --- | --- | --- |
| `USER.md` | AI が毎回知っておくべき自分のこと。4,000 字まで。会話の頭で読み込む MCP の resource。 | 毎晩書き直す。AI も `edit` できる |
| `MEMORY.md` | いちばん大事なことの要約と目次。MCP の resource。探す前に読む。 | 毎晩書き直す。AI も `edit` できる |
| `facts/*.md` | 1 ファイルに事実 1 つ。`about` タグ、日付、出典、`S`、`D`、最後に使った日、そのあとに事実。 | 夜のジョブだけ |
| `log/<日付>.jsonl` | 生ログ。会話、ツールの呼び出し、resource の読み込み、クライアントが始めたセッションを 1 件 1 行の JSON で。追記だけ。 | seahorse と `seahorse log` |
| `config.json` | 夜の設定: 動く条件とモデル。無くてもよい。 | 自分 |
| `night.json` | 夜が事実にし終えた最後の日と、その時刻。 | 夜のジョブ |

事実のファイル:

```markdown
---
about: [owner, garden]
date: 2026-12-02
source: [log/2026-12-02.jsonl#L14]
S: 3.7145
D: 5.1618
last_used: 2026-12-02
---
The owner waters the tomatoes every morning.
```

## 自分のマシンで動かす

Node 22.18 以上（repository は mise で Node 26 に固定）と Git が要る。ビルドは無く、Node が TypeScript をそのまま動かす。

```bash
git clone https://github.com/wwwyo/seahorse.git
cd seahorse
pnpm install
```

### stdio でつなぐ（おすすめ）

たいていの MCP クライアントはローカルの server を自分で起動する。clone した場所の絶対パスで、このコマンドを渡す:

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

クライアントごとに seahorse のプロセスが 1 つ立ち、全部が同じフォルダを使う。だから 1 つの AI が残したことを、ほかの AI も探せる。stdio にトークンは無い。プロセスを起動したクライアントだけが話せる。

### または 127.0.0.1 の HTTP で

コマンドではなく URL を受け取るクライアント向け:

```bash
export SEAHORSE_TOKEN=...          # 自分で決める。例: openssl rand -base64 32
pnpm start:http                    # http://127.0.0.1:8791/mcp（--port で変更）
```

```json
{ "url": "http://127.0.0.1:8791/mcp", "headers": { "Authorization": "Bearer <SEAHORSE_TOKEN>" } }
```

127.0.0.1 だけで待ち受け、トークンの無いリクエスト、別のホスト名、Web ページからのリクエスト（`Origin` ヘッダーつき）は断る。`SEAHORSE_TOKEN` が無いと起動しない。

### 会話を生ログに足す

ツールは自分の呼び出しを記録する。夜のジョブに会話も渡すには、クライアントが 1 行に 1 つの JSON で流し込む:

```bash
echo '{"speaker":"owner","text":"トマトに毎朝水をやる","client":"my-client"}' \
  | node /absolute/path/to/seahorse/src/local/main.ts log
```

1 行ずつ、言った通りに時刻つきで追記され、どこに入ったか（`log/<日付>.jsonl#L<行>`）を出す。形の崩れた行が 1 つでもあれば、何も追記しない。

### 夜を動かす

夜は、まだ夢にしていない生ログの日を昨日まで 1 日ずつ読み、モデルに判断させ、答えを確かめてから事実を書く。今日のログは後の夜に回す。失敗した日は次にやり直す。

決まった時刻ではなく、条件がそろったときに動く: 前回の dream から 24 時間以上たち、その間に 5 セッション以上使われていて（クライアントが MCP でつなぐたびに 1 セッション）、ほかで dream が動いていないとき。クライアントがセッションを始めるたびにこれを確かめ、そろっていれば夜を別のプロセスとして裏で始めるので、返答は待たされない。夜の出力は記憶のフォルダの隣のファイル（既定は `~/.seahorse-night.log`）に書く。手で動かすとき:

```bash
node /absolute/path/to/seahorse/src/local/main.ts night            # まだ夢にしていない日をすべて
node /absolute/path/to/seahorse/src/local/main.ts night --if-due   # 条件がそろっているときだけ
```

記憶のフォルダの `config.json` で、モデルと条件を選ぶ。無ければ:

```json
{ "dreaming": { "after": { "hours": 24, "sessions": 5 }, "model": { "kind": "claude-code" } } }
```

| `model` | 判断するもの |
| --- | --- |
| `{ "kind": "claude-code", "model"?: "sonnet", "command"?: "claude" }` | Claude Code をヘッドレス（`claude -p`。クライアントが `PATH` なしで seahorse を起動するなら `command` に絶対パスを書く）で動かす。このマシンでいまログインしているやり方のままなので、自分のサブスクリプションで動く。従量課金に切り替わらないよう `ANTHROPIC_API_KEY` と `ANTHROPIC_AUTH_TOKEN` を環境から外し、ツールなし、MCP サーバーなし、Claude Code の設定なしで、空のフォルダで動かす。 |
| `{ "kind": "local", "url": "http://127.0.0.1:11434/v1", "model": "..." }` | このマシンのモデル。OpenAI 互換の chat completions API（llama.cpp、LM Studio、Ollama など）。記憶をマシンの外に出さないよう、URL はこのマシンに限る。 |

モデルにはその日のログ、`USER.md`、`MEMORY.md`、事実を渡し、計画を JSON で答えさせる。書く前に計画を確かめる: 形と、出どころがすべてその日のログの行であること。

## ツール

| ツール | すること |
| --- | --- |
| `rg` | ripgrep と同じ引数（`["-i", "tomato"]`、`-l`、`-c`、`-C 2`、`-w`、`-g` など）で `facts/` を探し、ripgrep と同じ形で出す。ファイルは思い出しやすい順。 |
| `read` | `USER.md`、`MEMORY.md`、事実、生ログの行を、行番号つきで読む。 |
| `edit` | `USER.md`、`MEMORY.md` の文字列を置き換える。`old_string` が空なら末尾に足す。「忘れないで」と言われたことは AI が `MEMORY.md` に足し、夜に事実になる。 |

| resource | 中身 |
| --- | --- |
| `seahorse:///USER.md` | `USER.md` の全文。 |
| `seahorse:///MEMORY.md` | `MEMORY.md` の全文。 |

MCP の resource を毎回の会話に読み込めるクライアントは、両方を読み込む。サーバーの instructions でも、載っていなければ `read` で読むよう AI に頼んでいる。アシスタントが誰でどう振る舞うかはクライアントが持つもので、記憶の役目ではないので、seahorse は人格のファイルを持たない。記憶の使い方は、サーバーの MCP の instructions として渡す。

seahorse は特定のクライアントに依存しない。どの MCP クライアントでも使える。

## 開発

```bash
mise install
pnpm install
pnpm start                       # stdio。~/.seahorse を使う
pnpm check                       # Biome の lint と format の確認。pnpm format で直す
pnpm typecheck && pnpm test
```

記憶を Markdown にした理由: [docs/adr/0002-markdown-memory.md](adr/0002-markdown-memory.md)。人格のファイルを持たない理由: [docs/adr/0003-notes-as-resources.md](adr/0003-notes-as-resources.md)。ローカルを先にした理由: [docs/adr/0001-local-first.md](adr/0001-local-first.md)。 夜の判断と動く条件: [docs/adr/0004-night-model-and-trigger.md](adr/0004-night-model-and-trigger.md)。

## ホスティング（後で）

ホスティング版はローカル版の後に、同じ Markdown の記憶の上に作る。ホスティング版のコードはまだ無い。

| 秘密の値 | 置き場所 | 用途 |
| --- | --- | --- |
| `SEAHORSE_TOKEN` | 自分のシェル（ローカルの HTTP 用） | HTTP で MCP クライアントが送る bearer token。未設定なら HTTP では使えない。stdio では使わない。 |

## ライセンス

[MIT](../LICENSE)。ロゴのワードマークは [Inter](https://github.com/rsms/inter) の字形をアウトライン化したもので、[SIL Open Font License](../assets/logo/OFL-Inter.txt) に従う。
