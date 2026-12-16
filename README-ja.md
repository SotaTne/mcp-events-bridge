# mcp-events-bridge

[English](./README.md) | 日本語

[MCP Events (SEP-3415)](https://modelcontextprotocol.io/seps/3415-events-extension)に未対応でも、MCPツールを使えるエージェントがIDを指定してイベント本文を取得できるようにします。アプリはエージェントが読める通知先に、短い参照情報だけを送ります。

**開発状況**　v0.0.1の設計段階です。以下は予定しているAPIで、実装とnpm公開はこれからです。

## 設計思想

理想は、このライブラリが必要なくなることです。標準のMCP Events配送で十分なら、そのまま使ってください。必要な相手にだけBridgeを使い、不要になれば取り外せます。いつ使うかはアプリ側で決められます。

## インストール

公式TypeScript MCPサーバーSDKを利用中のアプリでは、公開後に以下のコマンドで追加できる予定です。MCPサーバーを持たずイベントの保存だけを行う場所では、`@mcp-events-bridge/core` だけを追加します。

```sh
pnpm add @mcp-events-bridge/core @mcp-events-bridge/tools
```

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
- [webhook](packages/webhook/README.md) — [SDK PR #3209](https://github.com/modelcontextprotocol/typescript-sdk/pull/3209) 準拠の暫定MCP Events Webhook Polyfill

## ロードマップ

### v0.0.1

- [ ] Core
- [ ] MCPツール
- [ ] Webhook対応
- [ ] 実行可能なサンプル
- [ ] ドキュメント
- [ ] npm公開

### 今後

- [ ] [SDK PR #3209](https://github.com/modelcontextprotocol/typescript-sdk/pull/3209) のリリース後に1行のimport変更での互換性を検証し、`@mcp-events-bridge/webhook` を廃止する

## 開発への参加

[CONTRIBUTING.md](CONTRIBUTING.md)、[アーキテクチャ](docs/architecture.md)、[セキュリティガイド](docs/security.md)をご覧ください。脆弱性の報告は[SECURITY.md](SECURITY.md)を参照してください。READMEを変更するときは日英両方を更新してください。

## ライセンス

[MIT](./LICENSE)
