# mcp-events-bridge

[English](./README.md) | 日本語

[MCP Events (SEP-3415)](https://modelcontextprotocol.io/seps/3415-events-extension)に未対応でも、MCPツールを使えるエージェントがIDを指定してイベント本文を取得できるようにします。アプリはエージェントが読める通知先に、短い参照情報だけを送ります。

**開発状況**　v0.0.1は実装とテストが済んでいます。npmにはまだ公開していません。

## 設計思想

理想は、このライブラリが必要なくなることです。標準のMCP Events配送で十分なら、そのまま使ってください。必要な相手にだけBridgeを使い、不要になれば取り外せます。いつ使うかはアプリ側で決められます。

## インストール

公式TypeScript MCPサーバーSDKを利用中のアプリでは、公開後に以下のコマンドで追加できます。MCPサーバーを持たずイベントの保存だけを行う場所では、`@mcp-events-bridge/core` だけを追加します。

```sh
pnpm add @mcp-events-bridge/core @mcp-events-bridge/tools
```

MCPサーバーのイベントをWebhookで受け取る場合は、`@mcp-events-bridge/webhook-client` も追加します（[パッケージ](#パッケージ)を参照）。

## 使い方

```ts
import { McpServer } from '@modelcontextprotocol/server'
import { createBridge, formatEventRef } from '@mcp-events-bridge/core'
import { registerTools } from '@mcp-events-bridge/tools'

const server = new McpServer({ name: 'example', version: '0.0.1' })
const bridge = createBridge({ toolName: 'github_events_fetch' })
registerTools(server, bridge)

const ref = await bridge.publish({
  name: 'github.push',
  data: { ref: 'refs/heads/main' },
})

console.log(formatEventRef(ref))
```

IDを短縮した通知例です。

```text
[mcp-events:github_events_fetch] github.push id=evt_123
```

## 仕組み

1. `publish` が本文を保存し、`{ id, name, tool }` を返します。この時点では通知しません。
2. アプリが参照情報をそのまま送るか、`formatEventRef` でテキストに変換して送ります。イベント名には信頼できる表示名を使います。
3. エージェントが `github_events_fetch` を `{ "id": "evt_123" }` で呼び出します。MCPの外で通知を受け取っても、ツール名から取得先が分かります。

Bridgeごとに一意な `toolName` を指定してください。取得用ツールは通常のMCPツールとして登録されます。初期設定では本文をメモリに保存します。複数プロセスで利用する場合はストアを共有し、取得のたびに権限を確認してください。取得した本文は外部データとして扱います。

## パッケージ

- [core](packages/core/README.md) — イベントの保存と参照情報の整形
- [tools](packages/tools/README.md) — 既存サーバーへの取得ツールの登録
- [webhook-client](packages/webhook-client/README.md) — 任意。MCPサーバーのイベントをWebhookで購読する。公式の[MCP Events](https://modelcontextprotocol.io/seps/3415-events-extension)クライアントをSDK 2.5で使う
- [webhook-server](packages/webhook-server/README.md) — 任意。自分のMCPサーバーからMCP Eventsを送る。公式のサーバー拡張をSDK 2.5で使う

## サンプル

- [examples/minimal](examples/minimal/src/index.ts) — イベントを保存し、参照情報を表示する
- [examples/hono](examples/hono/src/index.ts) — HonoでStreamable HTTPの取得ツールを提供する
- [tests/integration/webhook.test.ts](tests/integration/webhook.test.ts) — MCPサーバーのイベントをWebhookで受け取って保存し、エージェントとして取得する

## ロードマップ

### v0.0.1

- [x] Core
- [x] MCPツール
- [x] Webhook対応
- [x] 実行可能なサンプル
- [x] ドキュメント
- [ ] npm公開

### 今後

- [ ] SDK 2.6でMCP Events（[SDK PR #3209](https://github.com/modelcontextprotocol/typescript-sdk/pull/3209)）がリリースされたら、`@mcp-events-bridge/webhook-client` と `@mcp-events-bridge/webhook-server` を非推奨にする。移行はimport 1行の変更で済む

## 開発への参加

[CONTRIBUTING.md](CONTRIBUTING.md)、[アーキテクチャ](docs/architecture.md)、[セキュリティガイド](docs/security.md)をご覧ください。脆弱性の報告は[SECURITY.md](SECURITY.md)を参照してください。READMEを変更するときは日英両方を更新してください。

## ライセンス

[MIT](./LICENSE)
