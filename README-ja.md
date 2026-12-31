# mcp-events-polyfill

[English](./README.md) | 日本語

[MCP Events (SEP-3415)](https://modelcontextprotocol.io/seps/3415-events-extension) に未対応のエージェントでも、普通の MCP ツールとしてイベントを使えるようにします。

イベントは、公式の MCP SDK でいつもどおりに書きます。そのサーバーに、polyfill を 2 つの呼び出しで足すだけです。エージェントは変えなくてよく、MCP ツールを使えれば足ります。

## 使い方

```ts
import { createEventsBridge, registerEventsTools } from '@mcp-events-polyfill/tools'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { z } from 'zod'

// イベント。公式の MCP SDK の書き方のまま
const events = new EventsExtension()
const todoCreated = events.registerEvent('todo.created', {
  description: 'A to-do was created.',
  payloadSchema: z.object({ title: z.string() }),
  emitOnly: true,
})

// polyfill。エージェントの代わりに、自分のサーバーに聞きに行く
const bridge = createEventsBridge({
  modes: ['poll'],
  fetch: (request, authInfo) => mcp.fetch(request, { authInfo }),
})

const mcp = createMcpHandler(() => {
  const server = new McpServer({ name: 'todo', version: '1.0.0' }, { extensions: [events] })
  registerEventsTools(server, bridge) // polyfill
  return server
})

// 起きたとき
await todoCreated.emit({ data: { title: 'Buy milk' } })
```

MCP Events に対応したエージェントは、これまでどおり使えます。未対応のエージェントは、新しい 2 つのツールを使います。`events_list` でどんなイベントがあるかを見て、`events_poll` で前に聞いた後に起きたことを読みます。

利用者がいるなら、SDK の決まりどおり `getPrincipal` で区別します。polyfill は誰が呼んだかをそのまま渡し、誰がどのイベントを見てよいかはサーバーが決めます。

## 聞かれるのを待たず、知らせる

`push` か `webhook` にすると、エージェントは一度購読すれば、イベントのたびに知らせを受け取れます。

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

知らせは、チャットなど、エージェントが読める所に送ります。MCP には、MCP Events に未対応のエージェントを呼び起こす方法がないので、送り方は[コネクタ](packages/tools/README.md#connectors)として自分で決めます。知らせには ID だけが入り、本文はエージェントがツールで読みます。

| | `poll` | `webhook` | `push` |
| --- | --- | --- | --- |
| エージェントは | 自分から聞く | 知らせを受け取る | 知らせを受け取る |
| サーバーは | どこでもよい。サーバーレスでは、イベントを `check` で書く | どこでもよい。サーバーレスでもよい | 動き続ける必要がある |
| 上のコードに足すもの | なし | 誰が呼んだか、知らせの送り方、保存先、秘密の値 | 誰が呼んだか、知らせの送り方 |
| 例 | [poll の買い物リスト](examples/shopping-list-only-poll/README.md) | [webhook の買い物リスト](examples/shopping-list-only-webhook/README.md) | [push の買い物リスト](examples/shopping-list-only-push/README.md) |

`poll` は、ほかの 1 つと組み合わせられます。ただし、今の SDK では、サーバーレスで 1 つのイベントを [poll と webhook の両方](packages/tools/README.md#poll-and-webhook-on-serverless-hosts)にうまく使えません。

例は、同じアプリを 3 通りに作ったものです。家族が買い物リストに何かを足すと、自分のエージェントにわかります。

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

[CONTRIBUTING.md](CONTRIBUTING.md)、[設計原則](docs/principles.md)、[用語](docs/terms.md)、[アーキテクチャ](docs/architecture.md)、[セキュリティガイド](docs/security.md)、[webhookの署名鍵の仕組みと理由](packages/pipe/README.md#webhook-signing-secrets)をご覧ください。脆弱性の報告は[SECURITY.md](SECURITY.md)を参照してください。READMEを変更するときは日英両方を更新してください。

## ライセンス

[MIT](./LICENSE)
