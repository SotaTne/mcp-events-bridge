# @mcp-events-bridge/webhook-client

The official [MCP Events (SEP-3415)](https://modelcontextprotocol.io/seps/3415-events-extension) client extension for `@modelcontextprotocol/client` 2.5, until 2.6 ships it.

MCP Events was merged into the TypeScript SDK in [modelcontextprotocol/typescript-sdk#3209](https://github.com/modelcontextprotocol/typescript-sdk/pull/3209) but is not on npm yet. This package bundles the official code from that commit (`abf757e`) and sets it up on a 2.5 `Client`. It has no webhook code of its own: Standard Webhooks signature checks, the verification challenge, deduplication and subscription refresh are the SDK's.

## Install

```sh
pnpm add @mcp-events-bridge/webhook-client @modelcontextprotocol/client
```

Requires `@modelcontextprotocol/client` 2.5.x. Earlier versions have no `extensions` option; 2.6 ships Events itself, so use it directly there (see [Migrating to 2.6](#migrating-to-26)).

## Usage

The API is the SDK's `@modelcontextprotocol/client/ext/events`.

```ts
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { EventsClientExtension } from '@mcp-events-bridge/webhook-client'

const events = new EventsClientExtension({
  webhook: { url: 'https://agent.example.com/mcp-events' },
})
const client = new Client(
  { name: 'agent', version: '1.0.0' },
  { versionNegotiation: { mode: 'auto' }, extensions: [events] },
)
await client.connect(new StreamableHTTPClientTransport(new URL('https://todo.example.com/mcp')))

// Mount this at the webhook URL in any fetch-style server.
const webhookHandler: (request: Request) => Promise<Response> = events.createWebhookHandler()

const subscription = await events.subscribe<{ title: string }>({ name: 'todo.created' })
for await (const event of subscription) {
  console.log(event.data.title)
}
```

Events is used only on protocol `2026-07-28`, so a 2.5 `Client` needs `versionNegotiation: { mode: 'auto' }`. Without the `webhook` option, subscriptions poll.

## Differences from 2.6

What 2.5 cannot do for the official extension is done here through public APIs:

- Subscriptions learn that the connection closed, or that a fresh `connect` replaced it, from the client's `onclose` and `connect`. An `onclose` the application sets still runs, after them.
- Push delivery is never selected. `list()` leaves it out of each event type's delivery modes and drops push-only event types; a subscription uses webhook (with the `webhook` option set) or poll, and `delivery: 'push'` is refused with `NoCompatibleDeliveryModeError`. A 2.5 `Client` cannot open the stream push needs.

## Migrating to 2.6

Once `@modelcontextprotocol/client` 2.6 is released, import from it instead:

```diff
-import { EventsClientExtension } from '@mcp-events-bridge/webhook-client'
+import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
```

## License

MIT for this package's own code. The bundled SDK code is Apache-2.0; see [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
