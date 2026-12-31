# mcp-events-polyfill

[English](./README.md) | 日本語

[MCP Events (SEP-3415)](https://modelcontextprotocol.io/seps/3415-events-extension)に未対応のエージェントでも、普通のMCPツールとしてイベントを使えるようにします。入れるのはサーバー側です。エージェントは変えなくてよく、MCPツールを使えれば足ります。アプリはエージェントが読める通知先に短い参照だけを送り、エージェントはそのIDでイベント本文を読みます。

[構成図と処理の流れ](docs/architecture.md)

SDK 2.6.x の Poll・Push・Webhook は [Pipe](packages/pipe/README.md) から利用できます。以下の例では預けたイベントを読むツールを登録します。

## 設計思想

理想は、このライブラリが必要なくなることです。標準のMCP Eventsで足りるなら、そのまま使ってください。必要な相手にだけこのpolyfillを使い、不要になれば取り外せます。いつ使うかはアプリ側で決められます。

## インストール

公式TypeScript MCPサーバーSDKを利用中のアプリでは、公開後に以下のコマンドで追加できる予定です。MCPサーバーを持たずイベントの保存だけを行う場所では、`@mcp-events-polyfill/core` だけを追加します。

```sh
pnpm add @mcp-events-polyfill/core @mcp-events-polyfill/tools @modelcontextprotocol/client@~2.6.0
```

## 使い方

```ts
import { McpServer } from '@modelcontextprotocol/server'
import { createEventInbox, formatEventRef } from '@mcp-events-polyfill/core'
import { registerReadTool } from '@mcp-events-polyfill/tools'

const server = new McpServer({ name: 'example', version: '0.0.1' })
const inbox = createEventInbox({ toolName: 'github_events_read_by_id' })
registerReadTool(server, inbox)

const ref = await inbox.put({
  name: 'github.push',
  data: { ref: 'refs/heads/main' },
})

console.log(formatEventRef(ref))
```

IDを短縮した通知例です。

```text
[mcp-events:github_events_read_by_id] github.push id=evt_123
```

## 仕組み

1. `keep` が本文を保存し、`{ id, name, tool }` を返します。この時点では通知しません。
2. アプリが参照をそのまま送るか、`formatEventRef` でテキストに変換して送ります。イベント名には信頼できる表示名を使います。
3. エージェントが `github_events_read_by_id` を `{ "id": "evt_123" }` で呼び出します。MCPの外で通知を受け取っても、ツール名からどこで読めるかが分かります。

inboxごとに一意な `toolName` を指定してください。読むためのツールは通常のMCPツールとして登録されます。初期設定では本文をメモリに保存します。複数プロセスで利用する場合はストアを共有し、読むたびに権限を確認してください。読んだ本文は外部データとして扱います。

## パッケージ

- [core](packages/core/README.md) — イベントを預かり、参照を文字にする
- [tools](packages/tools/README.md) — 既存サーバーへのツールの登録（預けたイベントを読む、MCP Eventsの一覧・Poll・購読）
- [pipe](packages/pipe/README.md) — SDK 2.6.x で Events を呼び出す（一覧・Poll・Push・Webhook）
- [muse-connector](packages/muse-connector/README.md) — サーバーレスからも、自分の Muse に通知を送る（未公開）
- [noise-xx-aesgcm](packages/noise-xx-aesgcm/README.md) — そこで使う暗号化した通信路。単独でも使える（未公開）

## 例

買い物リストの例です。家族が何かを足すと、自分のエージェントにわかります。イベントの届け方ごとに 3 つあります。

- [webhook だけ](examples/shopping-list-only-webhook/README.md)：Cloudflare Workers で動きます。dots と Muse 向けです
- [poll だけ](examples/shopping-list-only-poll/README.md)：Cloudflare Workers で動きます。エージェントが自分から聞きに行くので、どのエージェントでも使えます
- [push だけ](examples/shopping-list-only-push/README.md)：自分で動かす Node.js サーバーです。Claude Code と Muse 向けです

## ロードマップ

### v0.0.1

- [x] Core
- [ ] MCPツール
- [x] Webhook対応
- [x] 実行可能なサンプル
- [ ] ドキュメント
- [ ] npm公開

## 開発への参加

[CONTRIBUTING.md](CONTRIBUTING.md)、[設計原則](docs/principles.md)、[用語](docs/terms.md)、[アーキテクチャ](docs/architecture.md)、[セキュリティガイド](docs/security.md)、[webhookの署名鍵の仕組みと理由](packages/pipe/README.md#webhook-signing-secrets)をご覧ください。脆弱性の報告は[SECURITY.md](SECURITY.md)を参照してください。READMEを変更するときは日英両方を更新してください。

## ライセンス

[MIT](./LICENSE)
