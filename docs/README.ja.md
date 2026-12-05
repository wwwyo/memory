<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/logo/memory-logo-dark.svg">
    <img src="../assets/logo/memory-logo.svg" alt="memory" height="71">
  </picture>
</h1>

[![CI](https://github.com/wwwyo/memory/actions/workflows/ci.yml/badge.svg)](https://github.com/wwwyo/memory/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](../LICENSE) · [English](../README.md)

使っているすべての AI に共通の、長く持つ記憶。ひとつの AI に一度話せば、ほかの AI も元の言葉と出どころつきで知っている。

英語版の [README](../README.md) が正本で、これはその日本語訳。

> **状態: 初期。** 自分のマシンで、ローカルの MCP server 1 つと、Git で履歴を持つ Markdown のフォルダ 1 つで動く。会話のためのツールが 3 つと resource が 1 つ、dreaming のための CLI、持ち主は 1 人。dreaming はクライアントが動かし、1 日ずつクライアント自身のモデルが判断する。Claude Code の plugin を同梱する。ホスティング版は後で用意する。

## 覚え方

- **自分が持つただのファイル。** 事実は Markdown で、1 ファイルに 1 つ、平らな 1 つのフォルダに置く。読める、grep できる、バックアップできる。前の版は全部 Git が持つ。
- **永遠に持つ。** 会話とツールの呼び出しの生ログは追記だけで、何も消さない。見るための画面は無く、AI に話しかけて使う。
- **コードのように探す。** AI は `rg`（ripgrep と同じ引数と出力）で探し、言い換えながら何度も探す。まず事実を思い出しやすい順に、次に生ログで話されたことを新しい日から並べる。どちらかはパス（`facts/…` か `log/…`）で分かる。埋め込みや意味での検索は使わない。
- **寝ているあいだに書く。** 昼に増えるのは生ログだけ。あとで dreaming が過ぎた日を 1 日ずつ事実にする。事実を足し、訂正されたものを上書きし、`MEMORY.md` を書き直す。いつ dream するかはクライアントが決める。記憶がどこで使われているかを知っているのはクライアントだけだから。
- **忘れる＝上書き。** 人と話すときと同じように言い直せばよい。事実はその場で書き直され、前の中身は Git に残る。削除の命令は無い。
- **3 種類だけ、タグなし。** 事実は semantic（自分とまわりの人・プロジェクト・決めたこと・好みについて、いつ知ったかに関係なく本当のこと）、episodic（ある日に起きたこと）、procedural（やり方）のどれか 1 つで、ほかの種類は弾く。自分についての事実も semantic。名前は本文にあるので、タグがなくても検索で見つかる。
- **自分のことだけ。** 一般的なことはモデルがもう知っている。事実に入れるのは自分とまわりに固有のことだけ。書くときも、出来事を semantic にまとめるときも同じ。
- **強さは FSRS。** 返答が頼って訂正されなかった事実は強まり（Good）、AI が読んだだけの事実は少し強まり（Hard）、訂正されたものは弱まる（Again）。検索で出てきただけでは使ったことにならず、使わない事実は残したまま順位だけ下がる。「忘れないで」は最初から強い（Easy）。[src/memory/fsrs.ts](../src/memory/fsrs.ts) を参照。
- **出どころつきで、話した言語のまま。** どの事実も元になった生ログの行を指し、言った通りに持つ。翻訳しない。

## 記憶のフォルダ

既定は `~/.memory`（`MEMORY_DIR` か `--dir <path>` で変えられる）。フォルダも中のファイルも自分だけが読める。

| 場所 | 中身 | 書くもの |
| --- | --- | --- |
| `MEMORY.md` | AI が毎回知っておくべき自分のこと、いちばん大事なことの要約と目次。8,000 字まで。いつも文脈に入れる唯一のノートで、会話の頭で読み込む MCP の resource。探す前に読む。 | dream のたびに書き直す。AI も `edit` できる |
| `facts/*.md` | 1 ファイルに事実 1 つ。種類、日付、出典、`S`、`D`、最後に使った日、そのあとに事実。 | dreaming だけ |
| `log/<日付>.jsonl` | 生ログ。会話、ツールの呼び出し、resource の読み込み、クライアントが始めたセッションを 1 件 1 行の JSON で。追記だけ。 | `memory` と `memory log` |
| `night.json` | dreaming が事実にし終えた最後の日と、その時刻。 | dreaming |

前の版のフォルダに `USER.md` が残っていれば、起動時にその中身を `MEMORY.md`（「About the owner (from USER.md)」の見出しの下）へ移す。元のファイルは Git に残る。種類ができる前の事実は、起動時に `about` タグを外して `semantic` にする。ほかの行はそのまま。本文に出てこないタグの名前は本文に足すので、検索で見つかる。元の形は Git に残る（Git に残せないときは次の起動まで待つ）。

事実のファイル:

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

## 自分のマシンで動かす

Node 22.18 以上、パッケージを入れる Bun（repository は mise で Node 26 と Bun を固定）と Git が要る。ビルドは無く、Node が TypeScript をそのまま動かす。

```bash
git clone https://github.com/wwwyo/memory.git
cd memory
bun install
```

### stdio でつなぐ（おすすめ）

たいていの MCP クライアントはローカルの server を自分で起動する。clone した場所の絶対パスで、このコマンドを渡す:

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

クライアントごとに `memory` のプロセスが 1 つ立ち、全部が同じフォルダを使う。だから 1 つの AI が残したことを、ほかの AI も探せる。stdio にトークンは無い。プロセスを起動したクライアントだけが話せる。

### または Claude Code の plugin で

[integrations/claude-code](../integrations/claude-code) が `memory` を Claude Code 用にまとめている。clone も install も要らない:

```
/plugin marketplace add wwwyo/memory
/plugin install memory@memory
```

MCP サーバー（1 ファイルに bundle したもの）、hook、skill が入る:

- **セッションの開始:** `MEMORY.md` を会話の文脈に入れる。dream の時期が来ていれば裏で dream を始める: 前回の dream から 24 時間以上たち、その間に 5 セッション以上あり、ほかで dream が動いていないとき。dream は Claude Code 自身をヘッドレス（`claude -p`）で動かし、いまログインしているやり方のままなので自分のサブスクリプションで動く。`ANTHROPIC_API_KEY` と `ANTHROPIC_AUTH_TOKEN` は環境から外し、ツールは一切なし、自分の設定・plugin・hook・MCP server もなしで動かす: 1 日ずつ読んで、計画の JSON Schema どおりの計画を返すだけで、それを hook が `memory dream apply` で適用する。記憶が受け付けなかった計画は理由を付けてもう一度だけ判断させ、それでも通らなければやめて、その日は待たせておく。出力は記憶のフォルダの隣のファイル（既定は `~/.memory-dream.log`）に書く。
- **毎回の発言と返答:** 生ログに足す。dreaming が、返答がどの事実に頼ったかを判断できるように。
- **`/memory:dream`:** いまのセッションで、すぐ dream する。`memory dream` を Bash で動かす（確認なしで動かせるのはこのコマンドだけ。計画をファイルに書くときは確認が出ることがある）。

設定は Claude Code が動く環境から読む。どれも任意: `MEMORY_DIR`（記憶のフォルダ）、`MEMORY_LOG=off`（会話はクライアントが `memory log` で自分で生ログに書くので、フックは書かない）、`MEMORY_DREAM=off`（裏で dream しない）、`MEMORY_DREAM_HOURS` と `MEMORY_DREAM_SESSIONS`（dream の時期）、`MEMORY_CLAUDE`（`claude` コマンド。必要なら絶対パス）。

### または 127.0.0.1 の HTTP で

コマンドではなく URL を受け取るクライアント向け:

```bash
export MEMORY_TOKEN=...           # 自分で決める。例: openssl rand -base64 32
bun run start:http                # http://127.0.0.1:8791/mcp（--port で変更）
```

```json
{ "url": "http://127.0.0.1:8791/mcp", "headers": { "Authorization": "Bearer <MEMORY_TOKEN>" } }
```

127.0.0.1 だけで待ち受け、トークンの無いリクエスト、別のホスト名、Web ページからのリクエスト（`Origin` ヘッダーつき）は断る。`MEMORY_TOKEN` が無いと起動しない。

### 会話を生ログに足す

ツールは自分の呼び出しを記録する。dreaming に会話も渡すには、クライアントが 1 行に 1 つの JSON で流し込む:

```bash
echo '{"speaker":"owner","text":"トマトに毎朝水をやる","client":"my-client"}' \
  | node /absolute/path/to/memory/src/local/main.ts log
```

1 行ずつ、言った通りに時刻つきで追記され、どこに入ったか（`log/<日付>.jsonl#L<行>`）を出す。形の崩れた行が 1 つでもあれば、何も追記しない。

### dream する

dreaming は、まだ夢にしていない生ログの日を昨日まで 1 日ずつ読み、事実を書く。今日のログは後の dream に回す。`memory` は dream のやり方を定め、結果を確かめるだけで、自分ではモデルを起動せず、決まった時刻にも動かない。クライアントが、自分の決めたときに、自分のモデルで、CLI を通して動かす。dreaming は会話の一部ではないので MCP のツールにはしない。クライアントが毎回の会話に持ち込まずに済むように。以下の `memory` は `node /absolute/path/to/memory/src/local/main.ts` のこと。

1. `memory dream status` が、前回 dream した時刻、それから始まったセッションの数（クライアントが MCP でつなぐたびに 1 セッション）、待っている過去の日、ほかで dream が動いているかを返す。クライアントはこれを見て、いま dream するかを決める。たとえば十分使われたあと 1 日 1 回。
2. `memory dream begin` が dream を押さえ、待っているいちばん古い日を出す: トークン、指示、その日の材料（引用する行番号つきの生ログ、`MEMORY.md`、事実）。`--json` を付けると、計画の JSON Schema も入った 1 つの JSON で出す。モデルに構造化出力で答えさせるクライアントのため。
3. クライアントのモデルがその日を判断し、`memory dream apply --token <トークン>` が計画を JSON で標準入力から（または `--plan <ファイル>` で）受け取る。`memory` は書く前に計画全体を確かめる: 形、事実の名前、出どころがすべてその日のログの行であること。通らなかった計画は何も変えず（終了コード 3、理由は標準エラー。それ以外の失敗は 1）、クライアントは直してもう一度 apply するか、`memory dream abort --token <トークン>` でやめる。
4. 待っている日があるあいだ、次の日を始める。

`memory notes` は MEMORY.md を出す。会話が始まる前にそれを context に入れるクライアントのため。

dream は一度に 1 つだけ。途中で落ちたクライアントが押さえておけるのは最長 1 時間。クライアントのモデルが読むものは、そのモデルが動く場所に送られる。

## ツール

| ツール | すること |
| --- | --- |
| `rg` | ripgrep と同じ引数（`["-i", "tomato"]`、`-l`、`-c`、`-C 2`、`-w`、`-g` など）で探し、ripgrep と同じ形で出す。まず事実を思い出しやすい順に（`facts/<name>.md:…`）、次に生ログで話されたことを新しい日から（`log/<日付>.jsonl:<行>:…`、事実が出典に書く行）。生ログのツールの呼び出しは探さない。パス（`facts`、`log`）や glob（`*.md`、`*.jsonl`）で絞れる。 |
| `read` | `MEMORY.md`、事実、生ログの行を、行番号つきで読む。 |
| `edit` | `MEMORY.md` の文字列を置き換える。`old_string` が空なら末尾に足す。8,000 字を超えない。「忘れないで」と言われたことは AI が `MEMORY.md` に足し、dreaming で事実になる。 |

| resource | 中身 |
| --- | --- |
| `memory:///MEMORY.md` | `MEMORY.md` の全文。 |

MCP の resource を毎回の会話に読み込めるクライアントは、それを読み込む。サーバーの instructions でも、載っていなければ `read` で読むよう AI に頼んでいる。アシスタントが誰でどう振る舞うかはクライアントが持つもので、記憶の役目ではないので、`memory` は人格のファイルを持たない。記憶の使い方は、サーバーの MCP の instructions として渡す。

`memory` は特定のクライアントに依存しない。どの MCP クライアントでも使える。

## 開発

```bash
mise install
bun install
bun run start                   # stdio。~/.memory を使う
bun run check                   # Biome の lint と format の確認。bun run format で直す
bun run typecheck && bun run test
bun run build:plugin            # src/ を変えたら Claude Code の plugin の bundle とライセンス表示を作り直す
```

記憶を Markdown にした理由: [docs/adr/0002-markdown-memory.md](adr/0002-markdown-memory.md)。人格のファイルを持たない理由: [docs/adr/0003-notes-as-resources.md](adr/0003-notes-as-resources.md)。ローカルを先にした理由: [docs/adr/0001-local-first.md](adr/0001-local-first.md)。 dreaming をクライアントが動かす理由: [docs/adr/0004-dreaming-run-by-the-client.md](adr/0004-dreaming-run-by-the-client.md)。それを CLI で動かす理由: [docs/adr/0008-dreaming-through-the-cli.md](adr/0008-dreaming-through-the-cli.md)。「使った」の数え方と Claude Code の plugin: [docs/adr/0005-uses-and-the-claude-code-plugin.md](adr/0005-uses-and-the-claude-code-plugin.md)。ノートを 1 つにし、`rg` で生ログも探す理由: [docs/adr/0006-one-note-and-raw-log-search.md](adr/0006-one-note-and-raw-log-search.md)。

## ホスティング（後で）

ホスティング版はローカル版の後に、同じ Markdown の記憶の上に作る。ホスティング版のコードはまだ無い。

| 秘密の値 | 置き場所 | 用途 |
| --- | --- | --- |
| `MEMORY_TOKEN` | 自分のシェル（ローカルの HTTP 用） | HTTP で MCP クライアントが送る bearer token。未設定なら HTTP では使えない。stdio では使わない。 |

## ライセンス

[MIT](../LICENSE)。ロゴのワードマークは [Inter](https://github.com/rsms/inter) の字形をアウトライン化したもので、[SIL Open Font License](../assets/logo/OFL-Inter.txt) に従う。
