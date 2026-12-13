# mcp-events-bridge

English | [日本語](#日本語)

Give agents that support MCP tools a way to fetch event payloads by ID. Your app sends a short reference through a channel the agent can read.

**Status** • Design for v0.0.1. The examples describe the proposed API. Implementation and npm publication are pending.

## Philosophy

Ideally, this library should not need to exist. Prefer native delivery when it works. Opt in for individual recipients and remove the bridge when they no longer need it. The application decides when to use it.

## Installation

Planned command after release, for apps already using the TypeScript MCP server SDK.

```sh
pnpm add mcp-events-bridge
```

## Quick start

```ts
import { McpServer } from '@modelcontextprotocol/server'
import { createBridge, formatEventRef } from 'mcp-events-bridge'

const server = new McpServer({ name: 'example', version: '0.0.1' })
const bridge = createBridge({ toolName: 'github_events_fetch' })
bridge.registerTools(server)

const ref = await bridge.publish({
  name: 'github.push',
  data: { ref: 'refs/heads/main' },
})

console.log(formatEventRef(ref))
```

Example notification with a shortened ID:

```text
[mcp-events:github_events_fetch] github.push id=evt_123
```

## How it works

1. `publish` saves the payload and returns `{ id, name, tool }`. It sends nothing.
2. Your app sends the reference as structured data or as text via `formatEventRef`. Use a trusted event label.
3. The agent calls `github_events_fetch` with `{ "id": "evt_123" }`. The tool name tells the agent where to fetch the event when the notification arrives outside MCP.

The default tool is `events_fetch`. It is a regular MCP tool. Use distinct names across bridges. The default store lives in memory. For multiple processes, use shared storage and enforce access on every read. Treat fetched data as untrusted.

## Packages

- [core](packages/core/README.md) — store events and format references
- [tools](packages/tools/README.md) — register the fetch tool on an existing server
- [webhook](packages/webhook/README.md) — optional MCP Events webhook receiver
- [mcp-events-bridge](packages/mcp-events-bridge/README.md) — combined core and tools API

## Roadmap

### v0.0.1

- [ ] Core
- [ ] MCP tools
- [ ] Webhook support
- [ ] Runnable examples
- [ ] Documentation
- [ ] Publish to npm

### Future

- [ ] Evaluate the official SDK receiver and retire redundant webhook code once delivery guarantees match.

## Contributing

Read the [architecture](docs/architecture.md) and [security guidance](docs/security.md). Please update both READMEs together.

## License

Pending selection.

---

## 日本語

MCPツールを使えるエージェントが、IDを指定してイベント本文を取得できるようにします。アプリはエージェントが読める通知先に、短い参照情報だけを送ります。

**開発状況**　v0.0.1の設計段階です。以下は予定しているAPIで、実装とnpm公開はこれからです。

## 設計思想

理想は、このライブラリが必要なくなることです。標準の配送方法で十分なら、そのまま使ってください。必要な相手にだけBridgeを使い、不要になれば取り外せます。いつ使うかはアプリ側で決められます。

## インストール

公式TypeScript MCPサーバーSDKを利用中のアプリでは、公開後に以下のコマンドで追加できる予定です。

```sh
pnpm add mcp-events-bridge
```

## 使い方

```ts
import { McpServer } from '@modelcontextprotocol/server'
import { createBridge, formatEventRef } from 'mcp-events-bridge'

const server = new McpServer({ name: 'example', version: '0.0.1' })
const bridge = createBridge({ toolName: 'github_events_fetch' })
bridge.registerTools(server)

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

標準のツール名は `events_fetch` です。通常のMCPツールとして登録するため、複数のBridgeを使う場合は別々の名前を指定してください。初期設定では本文をメモリに保存します。複数プロセスで利用する場合はストアを共有し、取得のたびに権限を確認してください。取得した本文は外部データとして扱います。

## パッケージ

- [core](packages/core/README.md) — イベントの保存と参照情報の整形
- [tools](packages/tools/README.md) — 既存サーバーへの取得ツールの登録
- [webhook](packages/webhook/README.md) — 必要に応じて追加するMCP EventsのWebhook受信機能
- [mcp-events-bridge](packages/mcp-events-bridge/README.md) — coreとtoolsをまとめたAPI

## ロードマップ

### v0.0.1

- [ ] Core
- [ ] MCPツール
- [ ] Webhook対応
- [ ] 実行可能なサンプル
- [ ] ドキュメント
- [ ] npm公開

### 今後

- [ ] 公式SDKの受信機能を評価し、同等の配送保証を確保できた段階で重複するWebhook実装を廃止する

## 開発への参加

[アーキテクチャ](docs/architecture.md)と[セキュリティガイド](docs/security.md)をご覧ください。READMEを変更するときは日英両方を更新してください。

## ライセンス

未決定です。
