# 設計：Events と同じ購読をツールで提供する（#19）

状態：設計中（下書き）。決まったら英語の `docs/architecture.md` に反映する。

## 1. 目標

MCP を知らない人でも、Events（SEP-3415）に対応していないエージェントに、MCP サーバーのイベントをチャットだけで追加できるようにする。エージェントは MCP サーバーを普通に追加するだけでよく、対応エージェントと同じ購読ができる。

### やらないこと

- MCP サーバーとは別に立つ中継サーバー（他人のサーバーを代わりに購読するもの）
- ブリッジからエージェントへの webhook 通知（ブリッジが外へ通信しない）
- push 配信
- OAuth などの認証の仕組み（MCP サーバーがもともと使っているものをそのまま使う）

## 2. 利用者（サーバーの作者）から見た形

Hono で動かす完全な例。`createEventsTools` はまだないので今は動かないが、実装したらこのまま動くことを目標にする（実装時に `examples/` へ置き、型チェックとテストを通す）。

```sh
pnpm add @mcp-events-bridge/core @mcp-events-bridge/tools @mcp-events-bridge/webhook-server \
  @modelcontextprotocol/server @modelcontextprotocol/hono hono @hono/node-server zod
```

```ts
import { serve } from '@hono/node-server'
import { createBridge, createMemoryStore, formatEventRef } from '@mcp-events-bridge/core'
import { createEventsTools } from '@mcp-events-bridge/tools'
import { EventsExtension } from '@mcp-events-bridge/webhook-server' // 2.6 では '@modelcontextprotocol/server/ext/events'
import { nodeWebhookSender } from '@mcp-events-bridge/webhook-server/node'
import { createMcpHonoApp } from '@modelcontextprotocol/hono'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import type { AuthInfo } from '@modelcontextprotocol/server'
import * as z from 'zod/v4'

// 1. 利用者の見分け方。ここでは固定のベアラーと利用者の表。実際のアプリでは、もともと使っている認証に置き換える。
const users = new Map([
  ['token-alice', { clientId: 'alice', slack: process.env.ALICE_SLACK_WEBHOOK_URL }],
  ['token-bob', { clientId: 'bob', slack: process.env.BOB_SLACK_WEBHOOK_URL }],
])

function authenticate(request: Request): AuthInfo | undefined {
  const token = request.headers.get('authorization')?.replace(/^Bearer /, '')
  const user = token === undefined ? undefined : users.get(token)
  return user === undefined ? undefined : { token: token!, clientId: user.clientId, scopes: [] }
}

// 2. 保存先と参照。参照の通知を受けたエージェントは events_fetch で本文を取りに来る。
const bridge = createBridge({ toolName: 'events_fetch', store: createMemoryStore() })

// 3. Events とツール。events は createEventsTools の中で作る。wrap は webhookSender と
//    trustedOrigins を包み、ブリッジ宛ての配信を横取りできるようにする。
const { events, registerEventsTools } = createEventsTools({
  bridge,
  modes: ['poll', 'webhook'], // ['poll'] なら 2 つ、['webhook'] なら 4 つ、両方なら 5 つ
  events: (wrap) =>
    new EventsExtension(
      wrap({
        getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null, // authInfo から決める（7 章）
        webhookTtlMs: 24 * 60 * 60 * 1000,
        webhookSender: nodeWebhookSender(), // Events 対応のクライアント宛ての配信はこれまでどおり
      }),
    ),
  // 参照ができたら呼ばれる。送り方と送り先はアプリが決める（ここでは利用者ごとの Slack）。
  onPublish: async (ref, { principal }) => {
    const slack = [...users.values()].find((user) => user.clientId === principal)?.slack
    if (slack === undefined) return
    await fetch(slack, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: formatEventRef(ref) }),
    })
  },
})

// 4. イベントの定義。Events のクライアントとツールのエージェントで共通。
const issueOpened = events.registerEvent('issue.opened', {
  emitOnly: true,
  description: 'An issue was opened in a repository',
  inputSchema: z.object({ repo: z.string() }),
  payloadSchema: z.object({ repo: z.string(), title: z.string(), url: z.string() }),
  match: (_ctx, event, args) => event.data.repo === args.repo, // 購読した repo のものだけ届ける
})

// 5. MCP サーバー。リクエストごとに作り、ツールを登録する。
const handler = createMcpHandler(() => {
  const server = new McpServer({ name: 'issues', version: '1.0.0' }, { extensions: [events] })
  registerEventsTools(server) // events_list、events_subscribe、events_unsubscribe、events_poll、events_fetch
  return server
})

const app = createMcpHonoApp()

app.all('/mcp', (c) => {
  const authInfo = authenticate(c.req.raw)
  if (authInfo === undefined) return c.json({ error: 'unauthorized' }, 401)
  return handler.fetch(c.req.raw, { authInfo })
})

// 6. イベントの発生源。ここでは例として HTTP で受けるが、実際には GitHub の webhook やアプリの処理から emit する。
app.post('/demo/issues', async (c) => {
  const issue = await c.req.json<{ repo: string; title: string; url: string }>()
  await issueOpened.emit({ data: issue })
  return c.body(null, 202)
})

serve({ fetch: app.fetch, port: 3000 })
```

エージェント（`Authorization: Bearer token-alice` で `http://localhost:3000/mcp` を追加したもの）から見ると、次のようにチャットだけで使える。

1. 「example/repo に issue ができたら教えて」→ エージェントが `events_list` で `issue.opened` を見つけ、`events_subscribe({ name: 'issue.opened', arguments: { repo: 'example/repo' } })` を呼ぶ
2. issue ができる（`/demo/issues` に POST）→ alice の Slack に `[mcp-events:events_fetch] issue.opened id=evt_…` が届く
3. エージェントが `events_fetch({ id: 'evt_…' })` で本文を取る。bob のトークンでは取れない
4. Slack を見ていなかった間の分は `events_poll` で拾い直せる

```mermaid
sequenceDiagram
    autonumber
    actor User as 利用者
    participant Agent as エージェント
    participant Server as MCP サーバー（＋ブリッジ）
    participant Slack as 利用者の Slack

    User->>Agent: 「example/repo に issue ができたら教えて」
    Agent->>Server: events_list
    Server-->>Agent: issue.opened など
    Agent->>Server: events_subscribe（issue.opened, repo: example/repo）
    Server-->>Agent: 購読できた
    Note over Server: issue ができて emit
    Server->>Server: 保存して参照を作る（alice の分）
    Server->>Slack: onPublish がアプリの方法で送る：[mcp-events:events_fetch] issue.opened id=evt_…
    Slack-->>Agent: エージェントが参照を読む
    Agent->>Server: events_fetch（id）
    Server-->>Agent: 本文（alice のものだけ）
    Agent->>User: 「新しい issue です：…」
    Note over Agent,Server: 見ていなかった間の分は events_poll で拾い直す
```

サーバーの作者がすることは、これまでの Events の設定を `createEventsTools` で包み、`registerEventsTools(server)` と `onPublish` を足すことだけ。イベントの定義（`match`、`transform`、`onSubscribe`、`check`）は、Events のクライアントとツールのエージェントで共通。

### 比較：mcp-events-bridge を使わない場合

同じアプリを、公式の Events だけで書いたもの。SDK 2.6 で Events がリリースされた後の形で、2.5 では動かない（2.5 には Events がなく、今は webhook-server で補っている）。エージェントは Events に対応していて、自分の webhook の受信口を持っている必要がある。

```ts
import { serve } from '@hono/node-server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { nodeWebhookSender } from '@modelcontextprotocol/server/ext/events/node'
import { createMcpHonoApp } from '@modelcontextprotocol/hono'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import type { AuthInfo } from '@modelcontextprotocol/server'
import * as z from 'zod/v4'

// 1. 利用者の見分け方（ブリッジありと同じ）。通知先の Slack は要らない。
const users = new Map([
  ['token-alice', { clientId: 'alice' }],
  ['token-bob', { clientId: 'bob' }],
])

function authenticate(request: Request): AuthInfo | undefined {
  const token = request.headers.get('authorization')?.replace(/^Bearer /, '')
  const user = token === undefined ? undefined : users.get(token)
  return user === undefined ? undefined : { token: token!, clientId: user.clientId, scopes: [] }
}

// 2. 保存先と参照は要らない。イベントの本文は webhook でエージェントに直接届く。

// 3. Events。普通に作る。
const events = new EventsExtension({
  getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
  webhookTtlMs: 24 * 60 * 60 * 1000,
  webhookSender: nodeWebhookSender(), // エージェントが購読時に指定した URL に送る
})

// 4. イベントの定義（ブリッジありと同じ）
const issueOpened = events.registerEvent('issue.opened', {
  emitOnly: true,
  description: 'An issue was opened in a repository',
  inputSchema: z.object({ repo: z.string() }),
  payloadSchema: z.object({ repo: z.string(), title: z.string(), url: z.string() }),
  match: (_ctx, event, args) => event.data.repo === args.repo,
})

// 5. MCP サーバー。ツールは登録しない（events/* のメソッドを EventsExtension が出す）。
const handler = createMcpHandler(
  () => new McpServer({ name: 'issues', version: '1.0.0' }, { extensions: [events] }),
)

const app = createMcpHonoApp()

app.all('/mcp', (c) => {
  const authInfo = authenticate(c.req.raw)
  if (authInfo === undefined) return c.json({ error: 'unauthorized' }, 401)
  return handler.fetch(c.req.raw, { authInfo })
})

// 6. イベントの発生源（ブリッジありと同じ）
app.post('/demo/issues', async (c) => {
  const issue = await c.req.json<{ repo: string; title: string; url: string }>()
  await issueOpened.emit({ data: issue })
  return c.body(null, 202)
})

serve({ fetch: app.fetch, port: 3000 })
```

```mermaid
sequenceDiagram
    autonumber
    actor User as 利用者
    participant Agent as エージェント（Events 対応、受信口あり）
    participant Server as MCP サーバー

    User->>Agent: 「example/repo に issue ができたら教えて」
    Agent->>Server: events/list
    Server-->>Agent: issue.opened など
    Agent->>Server: events/subscribe（issue.opened, repo: example/repo, delivery: url, secret）
    Server->>Agent: 受信口に検証の POST
    Agent-->>Server: チャレンジを返す
    Server-->>Agent: 購読 ID、refreshBefore
    Note over Server: issue ができて emit
    Server->>Agent: 受信口に本文の POST（署名付き）
    Agent->>Agent: 署名を確かめる
    Agent->>User: 「新しい issue です：…」
    Note over Agent,Server: refreshBefore の前に events/subscribe を送り直す
```

#### 違い

| | ブリッジあり | ブリッジなし（公式だけ） |
|---|---|---|
| 対象のエージェント | ツールが使えれば何でもよい（古いプロトコルでもよい） | Events 対応で、外から届く https の受信口を持つもの |
| サーバーの作者が足すもの | `createEventsTools`（`events` の作成を包む）、`registerEventsTools(server)`、`onPublish`、保存先 | なし |
| イベントの定義 | 同じ | 同じ |
| 届け方 | 参照だけをアプリのチャネル（Slack など）で送り、本文は `events_fetch` で取らせる | 本文を webhook でエージェントの受信口に直接送る |
| サーバーが外へ送る先 | アプリが決めた通知先だけ | エージェントが購読時に指定した URL（公式の SSRF 対策と検証で守る） |
| 本文の保存 | サーバー側に保存する（保存期間の管理が要る） | 保存しない |
| エージェント側の仕事 | ツールを呼ぶだけ | 受信口、署名の確認、購読の更新 |

ブリッジありのコードとの差分は、`createEventsTools` まわりと通知先、保存先だけで、イベントの定義と Hono のルートは変わらない。エージェントが Events に対応したら、サーバーはブリッジありのまま、Events のメソッドでもツールでも受けられる。

## 3. ツール

Events のメソッドと同じ名前・引数・結果の形にそろえる。

| ツール | 対応するメソッド | 引数 | Events との違い |
|---|---|---|---|
| `events_list` | `events/list` | `cursor` | なし |
| `events_subscribe` | `events/subscribe` | `name`、`arguments`、`cursor`、`maxAgeMs` | `delivery` がない（届け先はブリッジ） |
| `events_unsubscribe` | `events/unsubscribe` | `name`、`arguments` | `delivery` がない |
| `events_poll` | `events/poll` | `name`、`arguments`、`cursor`、`maxAgeMs`、`maxEvents` | なし |
| `events_fetch` | なし | `id` | 参照を受け取ったときに 1 件取る |

| 構成（`modes`） | 登録するツール |
|---|---|
| `['poll']` | `events_list`、`events_poll` |
| `['webhook']` | `events_list`、`events_subscribe`、`events_unsubscribe`、`events_fetch` |
| `['poll', 'webhook']` | 5 つすべて |

- 公式でも `events/subscribe` と `events/unsubscribe` は webhook 専用。ツールの `events_subscribe` は、webhook の購読の届け先をブリッジにしたもの。
- ツールの結果は `structuredContent` にメソッドの結果と同じ JSON を入れ、`content` には同じ JSON をテキストで入れる（今の `events_fetch` と同じ）。
- エラーは、Events の `EventsError` と同じ種類（`notFound`、`forbidden`、`invalidParams` など）を `isError: true` の結果で返す。

## 4. 中心の課題：ツールから公式の Events 処理をどう使うか

公式の `EventsExtension` は、`events/*` の処理の入口で「接続が `2026-07-28` 以降か」を確かめ、そうでなければ `-32601`（メソッドなし）を返す（`eraGate.ts` の `assertModernServer`）。ツールしか使えないエージェントの多くは古いプロトコル（`2025-11-25`）でつなぐので、ツールの処理の中で、その接続のまま公式の処理を呼ぶことはできない。

### 案 A：ブリッジ専用の内部接続を通して、公式の処理をそのまま使う（推奨）

```mermaid
sequenceDiagram
    autonumber
    participant Agent as エージェント
    participant Public as 外向けの McpServer
    participant Bridge as ブリッジ（createEventsTools）
    participant Internal as 内部用 McpServer
    participant Events as EventsExtension（共有）

    Note over Agent,Public: 古いプロトコル（2025-11-25）でもよい
    Agent->>Public: tools/call events_subscribe（name, arguments）
    Public->>Bridge: ツールの処理（呼んだ相手の authInfo）
    Bridge->>Internal: events/subscribe（2026-07-28、同じ authInfo、届け先は https://bridge.invalid/…）
    Internal->>Events: 公式の購読処理（getPrincipal、onSubscribe）
    Events->>Bridge: webhookSender で検証の POST（横取り）
    Bridge-->>Events: チャレンジを返す
    Events-->>Internal: 購読 ID、refreshBefore
    Internal-->>Bridge: 結果
    Bridge-->>Agent: ツールの結果（events/subscribe と同じ形）

    Note over Events: アプリが emit
    Events->>Bridge: webhookSender でイベントの POST（match、transform 済み、署名付き）
    Bridge->>Bridge: 署名を確かめ、bridge.publish で保存（principal 付き）
    Bridge-->>Events: 2xx
    Bridge->>Bridge: onPublish(ref, principal)
```

1. ブリッジは、同じ `EventsExtension` を持つ内部用の `McpServer` を 1 つ作り、`InMemoryTransport` で新しいプロトコルの接続を張る。`EventsExtension` の状態（購読、バッファ、リース）は拡張のインスタンスが持つので、外向けのサーバーと内部用のサーバーで共有される。
2. ツールが呼ばれたら、同じ引数で `events/*` のリクエストを内部接続に送る。このとき、ツールを呼んだ相手の `authInfo` を付ける（`InMemoryTransport.send` の `options.authInfo`）。公式の `getPrincipal` は外から来たリクエストと同じ相手を見分ける。
3. webhook の購読は、届け先 URL をブリッジ内部の URL（例：`https://bridge.invalid/<購読の鍵>`）にし、その起点を `trustedOrigins` に入れる。2 章の `wrap` がこれを行う。ブリッジは `webhookSender` を包み、内部の URL 宛ての POST だけを横取りして処理する（検証のチャレンジに答える、署名を確かめる、`bridge.publish` で保存する、`onPublish` を呼ぶ）。ほかの宛ては、アプリの元の `webhookSender` にそのまま渡す。

よいところ：
- `match`、`transform`、`onSubscribe`、`check` の繰り返し、cursor、再送、`gap`、上限など、公式の振る舞いをすべてそのまま使える。ブリッジ側で作り直さない。
- 使うのは公開 API（`InMemoryTransport`、`webhookSender`、`trustedOrigins`）だけ。2.6 で公式の `EventsExtension` に替えても同じ形で動く。
- 「ブリッジの役割は `webhookSender` のカスタム」という見立てとも合う。

弱いところ・確かめること（スパイクで確認する）：
- `InMemoryTransport` で渡した `authInfo` が、公式の処理の `ctx.http?.authInfo` に届くか。届かなければ、`getPrincipal` を包む必要がある。
- アプリの `getPrincipal` が `authInfo` 以外（IP やヘッダー）で相手を見分けている場合は、内部接続では同じ結果にならない。`getPrincipal` は `authInfo` から決めることを前提条件として書く。
- 内部の URL は `https` で、`trustedOrigins` に足す必要がある。2 章のとおり、`createEventsTools` が `EventsExtension` の作成を受け持ち、`wrap` で足す。
- 内部用 `McpServer` 1 つで、多くの相手の呼び出しを同時にさばけるか（リクエストごとに `authInfo` が違うだけなので、さばけるはず）。

### 案 B：イベントの定義を横取りして、配信をブリッジで作り直す

`registerEvent` を包んで定義（`match`、`transform` など）を受け取り、ツール経由の購読への振り分けをブリッジ自身が行う。古いプロトコルの制限は関係なくなる。

- よいところ：公式の内部の動きに頼らない。
- 弱いところ：cursor、リース、`check` の繰り返し、再送、上限などを作り直すことになり、公式と振る舞いがずれる。`check` 型まで含めると量が大きい。

### 案 C：プロトコルの版を偽って、公式の処理を直接呼ぶ

`setup` に渡す `ctx` を包んで処理の関数を受け取り、ツールの中では版の確認が通るように見せかけて呼ぶ。

- 弱いところ：公式がわざと設けている制限を破る。`server` を差し替えると、公式内部の対応表（サーバーをキーにした `WeakMap` など）が壊れる。採らない。

### 結論

案 A を採る。最初の PR でスパイク（内部接続で `authInfo` が届くか、内部の URL への webhook 購読が成立するか）を作り、だめなら案 B に切り替える。

## 5. データの持ち方

### poll（`events_poll`）

公式の `events/poll` をそのまま内部接続で呼ぶ。ブリッジは何も保存しない。cursor はエージェントが持つ。

### webhook（`events_subscribe` → 参照 → `events_fetch`）

- 公式の webhook 購読 1 つ ＝ ツール経由の購読 1 つ。購読の鍵は `(principal, name, arguments)`。公式の購読の鍵 `(principal, name, arguments, url)` と 1 対 1 にするため、内部の URL に `(principal, name, arguments)` から作った値を入れる。
- 署名の鍵（`whsec_`）は、購読ごとにブリッジが作り、`(principal, name, arguments)` をキーに保存する。再起動しても購読を続けられるよう、`EventStore` とは別の保存先（`SubscriptionStore`）に置く。メモリ版を既定とし、作者が差し替えられるようにする。
- 届いたイベントは `bridge.publish` で保存する。保存するときに `principal` を一緒に記録し、`events_fetch` は呼んだ相手の `principal` と一致するものだけ返す（core の `StoredEvent` に `principal` を足す。今の `EventStore` の形は変えない）。
- `onPublish(ref, { principal, subscription })` を呼ぶ。失敗しても保存は取り消さない（今の core と同じ）。

## 6. パッケージの分け方

| パッケージ | 変更 |
|---|---|
| `core` | `StoredEvent` に任意の `principal` を追加。`bridge.fetch(id, { principal })` で相手を確かめる |
| `tools` | `createEventsTools` を追加（5 つのツール、内部接続、`webhookSender` の包み）。今の `registerTools`（`events_fetch` だけ）は残す |
| `webhook-server` | 変更なし（公式と同じ API のまま） |
| `webhook-client` | 変更なし |

`tools` は、Events の実装（今は `webhook-server`、2.6 では公式）を `EventsExtension` 型として受け取るだけにし、どちらにも直接は依存しない。型は `@modelcontextprotocol/server` 2.5 の `ServerExtension` と、必要な最小限のメソッドで表す。

## 7. 安全

- ブリッジが外へ送るのは、アプリの元の `webhookSender` に渡す、ほかの購読者宛ての POST だけ。ブリッジ自身が新しい宛先へ送ることはない。
- 内部の URL は `.invalid`（RFC 2606 で実在しないと決まっている名前）にし、横取りし損ねても外へは出ないようにする。
- 認証と出し分けは MCP サーバーのもの（`getPrincipal`、`onSubscribe`、`match`、`transform`）がそのまま効く。
- `events_fetch` は、保存時の `principal` と呼んだ相手が一致するときだけ返す。
- `getPrincipal` のないサーバーでは、公式と同じく webhook の構成（`events_subscribe`）は使えない。poll だけの構成は使える（全員で 1 つのリースを共有する）。

## 8. 2.6 への移行

- サーバーの作者は、`EventsExtension` の import を公式に替えるだけ。`createEventsTools` はそのまま使える。
- エージェントが Events に対応したら、poll の構成はツール名をメソッドに置き換えるだけで移れる。webhook の構成は、エージェント側に受信口が要る。

## 9. 未決

1. `createEventsTools` が `EventsExtension` の作成を受け持つ形（2 章の `events: (wrap) => …`）でよいか。作者が `webhookSender` や `trustedOrigins` を自分で包む形よりは間違いにくいが、作り方が普通の Events と少し変わる。
2. 保存期間と、取り出されなかったイベントの扱い。
3. `onPublish` が失敗したときに、再送するか（今は再送しない）。
4. ツールの名前を変えられるようにするか（`events_` の接頭辞を、複数のサーバーで衝突しないように変えたい場合）。

## 10. 進め方（PR の分け方）

1. スパイク：内部接続で `authInfo` が届くこと、内部の URL への webhook 購読と横取りが成立することを、テストで確かめる。だめなら案 B に切り替えてこの文書を直す。
2. `core`：`principal` 付きの保存と取り出し。
3. `tools`：poll の構成（`events_list`、`events_poll`）。
4. `tools`：webhook の構成（`events_subscribe`、`events_unsubscribe`、`onPublish`、`SubscriptionStore`）。
5. 結合テストと例（チャットのエージェントを模したもの）、ドキュメント。
