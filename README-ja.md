# mcp-events-polyfill

[English](./README.md) | 日本語

[MCP Events (SEP-3415)](https://modelcontextprotocol.io/seps/3415-events-extension) に未対応のエージェントでも、普通の MCP ツールとしてイベントを使えるようにします。

イベントは、公式の MCP SDK でいつもどおりに書きます。そのサーバーに、polyfill を 2 つの呼び出しで足すだけです。エージェントは変えなくてよく、MCP ツールを使えれば足ります。

**別のサーバーも、新しいポートも要りません。** polyfill は自分のサーバーと同じプロセスで動き、`poll`、`push`、`webhook` のどれでも、ネットワークを一度も通さずにイベントを受け取ります。`webhook` と `push` では、そこから、自分で決めた方法でエージェントに知らせます。

エージェントが MCP Events に対応したら、polyfill だけを外せます。イベントは書き直さずに済みます。

## どれを選ぶか

**チャットや API などで、アプリからエージェントにメッセージを送れるなら、`webhook` を選びます。** どこでも動き、プロセスが止まっても購読は続きます。送る手段がなければ、`poll` を使います。

| | `webhook` | `poll` | `push` |
| --- | --- | --- | --- |
| エージェントは | 知らせを受け取る | 自分から聞く | 知らせを受け取る |
| 自分で書くもの | 知らせの送り方と、2 つの保存先 | 特になし | 知らせの送り方 |
| サーバーは | どこでもよい。サーバーレスでもよい | どこでもよい。サーバーレスでは、イベントを `check` で書く | 動き続ける必要がある |
| 例 | [webhook の買い物リスト](examples/shopping-list-only-webhook/README.md) | [poll の買い物リスト](examples/shopping-list-only-poll/README.md) | [push の買い物リスト](examples/shopping-list-only-push/README.md) |

`poll` は、ほかの 1 つと組み合わせられます。ただし、今の SDK では、サーバーレスで 1 つのイベントを [poll と webhook の両方](packages/tools/README.md#poll-and-webhook-on-serverless-hosts)にうまく使えません。

例は、同じアプリを 3 通りに作ったものです。家族が買い物リストに何かを足すと、自分のエージェントにわかります。

## 使い方

### webhook

エージェントは一度購読すれば、イベントのたびに知らせを受け取れます。

```mermaid
sequenceDiagram
  participant A as エージェント
  participant S as polyfill を足したサーバー
  A->>S: events_subscribe(todo.created)
  Note over S: ToDo が作られる
  S->>A: [mcp-events:events_read_by_id] todo.created id=evt_123
  A->>S: events_read_by_id(evt_123)
  S-->>A: イベントの本文
```

知らせには ID だけが入り、本文はエージェントがツールで読みます。MCP には、MCP Events に未対応のエージェントを呼び起こす方法がないので、知らせの送り方は[コネクタ](packages/tools/README.md#connectors)として自分で決めます。試すだけなら、データベースは要りません。

```ts
import { createEventsBridge, registerEventsTools } from '@mcp-events-polyfill/tools'
import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import {
  EventsExtension,
  InMemoryWebhookSubscriptionStore,
} from '@modelcontextprotocol/server/ext/events'
import { z } from 'zod'

// 誰が呼んだか。認証で確かめた値を使い、イベントと polyfill で同じにする
const principalOf = (authInfo?: AuthInfo) => (authInfo?.extra?.userId as string) ?? null

const webhookStore = new InMemoryWebhookSubscriptionStore() // まず試すため。本番では置き換える

// polyfill。エージェントの代わりに、自分のサーバーのイベントを購読する
const bridge = createEventsBridge({
  modes: ['webhook'],
  fetch: (request, authInfo) => mcp.fetch(request, { authInfo }),
  principalOf,
  destinationOf: () => undefined, // 同じ人のエージェントは、みな購読を共有する
  // この人のエージェントへの知らせの送り方。sendToAgentOf は自分で書く
  createConnector: ({ principal }) => ({
    sendMessage: ({ text }) => sendToAgentOf(principal, text),
  }),
  webhookStore,
  webhookMasterSecret: process.env.WEBHOOK_MASTER_SECRET!, // openssl rand -base64 32
})

// イベント。公式の MCP SDK の書き方のまま
const events = new EventsExtension({
  getPrincipal: (ctx) => principalOf(ctx.http?.authInfo),
  webhookStore,
  webhookSender: bridge.createWebhookSender(),
  webhookTtlMs: 30 * 24 * 60 * 60 * 1000, // 購読が続く長さ
})
const todoCreated = events.registerEvent('todo.created', {
  description: 'A to-do was created.',
  payloadSchema: z.object({ title: z.string() }),
  emitOnly: true,
  match: ({ principal }, { data }) => canSee(principal, data), // 誰が見てよいか。自分で書く
})

const mcp = createMcpHandler(() => {
  const server = new McpServer({ name: 'todo', version: '1.0.0' }, { extensions: [events] })
  registerEventsTools(server, bridge) // polyfill
  return server
})

// 起きたとき
await todoCreated.emit({ data: { title: 'Buy milk' } })
```

MCP Events に対応したエージェントは、直接イベントを使えます。そちらにも webhook を送るなら、[その送り方も渡します](packages/tools/README.md#subscribe-by-webhook)。polyfill の webhook はプロセスの外に出ないので、受け取るための URL を公開する必要はありません。

#### 本番で使うとき

- **2 つの保存先をデータベースにします。** メモリのままでは、再起動すると購読も、まだ読まれていないイベントも消えます。SDK が webhook のために使う `webhookStore` を置き換え、イベントを置く [`store`](packages/tools/README.md#the-store) を bridge に渡します。Cloudflare Workers 用は[例](examples/shopping-list-only-webhook/src/storage.ts)にあります。
- **送れなかった知らせを送り直します。** イベントは預けたまま残りますが、polyfill は自分からは送り直しません。自分のキューに入れてください。

  ```ts
  const bridge = createEventsBridge({
    // 上の設定に加えて
    onNotifyFail: (error, message) => queue.add(message),
  })

  // あとで、キューの処理の中で
  await sendToAgentOf(message.principal, message.text)
  ```

- **購読は `refreshBefore` で終わり、誰にも知らされません。** それまでに、エージェントがもう一度購読する必要があります。期限は `events_subscribe` と `events_status` の答えに入っています。
- **サーバーレスでは**、イベントに `replay: false` を足し、`emit` の後に `events.settled()` を待ちます。待たないと、知らせを送る前にプロセスが止まることがあります。

### poll

エージェントが自分から聞きに来るので、送り方を書く必要はありません。上のコードの `events` と `bridge` を置き換え、`webhookStore` を消します。

```ts
const events = new EventsExtension({ getPrincipal: (ctx) => principalOf(ctx.http?.authInfo) })

const bridge = createEventsBridge({
  modes: ['poll'],
  fetch: (request, authInfo) => mcp.fetch(request, { authInfo }),
})
```

エージェントは 2 つのツールを使います。`events_list` でどんなイベントがあるかを見て、`events_poll` で前に聞いた後に起きたことを読みます。

### push

`webhook` と同じように知らせを受け取れて、保存先を書かずに済みます。ただし、サーバーは動き続ける必要があり、止まると購読も終わります。`webhook` のコードの `events` と `bridge` を置き換え、`webhookStore` を消します。

```ts
const events = new EventsExtension({ getPrincipal: (ctx) => principalOf(ctx.http?.authInfo) })

const bridge = createEventsBridge({
  modes: ['push'],
  fetch: (request, authInfo) => mcp.fetch(request, { authInfo }),
  principalOf,
  destinationOf: () => undefined,
  createConnector: ({ principal }) => ({
    sendMessage: ({ text }) => sendToAgentOf(principal, text),
  }),
})
```

## 設計思想

理想は、このライブラリが必要なくなることです。標準の MCP Events で足りるなら、そのまま使ってください。エージェントが対応して要らなくなれば、取り外せます。

## インストール

まだ npm に公開していません。公開後は、TypeScript の MCP サーバー SDK 2.6.x と Node.js 24 以上を使うアプリに、次のコマンドで追加できる予定です。

```sh
pnpm add @mcp-events-polyfill/tools @modelcontextprotocol/client@~2.6.0
```

## パッケージ

- [tools](packages/tools/README.md)：polyfill の本体。`createEventsBridge` と `registerEventsTools` があります。**まずはここから**
- [core](packages/core/README.md)：MCP Events を使わず、どこから来たイベントでも預かり、エージェントが ID で読めるようにします
- [muse-connector](packages/muse-connector/README.md)：サーバーレスからも、自分の Muse に知らせを送ります（未公開）

次の 2 つは、上のパッケージの中で使っています。

- [pipe](packages/pipe/README.md)：tools の中で使う、MCP Events のクライアント
- [noise-xx-aesgcm](packages/noise-xx-aesgcm/README.md)：muse-connector の中で使う、暗号化した通信路

## ロードマップ

### v0.0.1

- [x] Core
- [x] MCP ツール
- [x] Webhook 対応
- [x] 実行可能なサンプル
- [x] ドキュメント
- [ ] npm 公開

## 開発への参加

[CONTRIBUTING.md](CONTRIBUTING.md)、[設計原則](docs/principles-ja.md)、[用語](docs/terms-ja.md)、[アーキテクチャ](docs/architecture.md)、[セキュリティガイド](docs/security.md)、[webhookの署名鍵の仕組みと理由](packages/pipe/README.md#webhook-signing-secrets)をご覧ください。脆弱性の報告は[SECURITY.md](SECURITY.md)を参照してください。READMEを変更するときは日英両方を更新してください。

## ライセンス

[MIT](./LICENSE)
