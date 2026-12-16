# @mcp-events-bridge/webhook-server

The official [MCP Events (SEP-3415)](https://modelcontextprotocol.io/seps/3415-events-extension) server extension for `@modelcontextprotocol/server` 2.5, until 2.6 ships it.

MCP Events was merged into the TypeScript SDK in [modelcontextprotocol/typescript-sdk#3209](https://github.com/modelcontextprotocol/typescript-sdk/pull/3209) but is not on npm yet. This package bundles the official code from that commit (`abf757e`) and sets it up on a 2.5 `McpServer`. It has no webhook code of its own: endpoint verification, Standard Webhooks signatures, retries and subscriptions are the SDK's.

## Install

```sh
pnpm add @mcp-events-bridge/webhook-server @modelcontextprotocol/server
```

Requires `@modelcontextprotocol/server` 2.5.x. Earlier versions have no `extensions` option; 2.6 ships Events itself, so use it directly there (see [Migrating to 2.6](#migrating-to-26)).

## Usage

The API is the SDK's `@modelcontextprotocol/server/ext/events`, and `nodeWebhookSender` comes from `./node`.

```ts
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { EventsExtension } from '@mcp-events-bridge/webhook-server'
import { nodeWebhookSender } from '@mcp-events-bridge/webhook-server/node'
import * as z from 'zod/v4'

const events = new EventsExtension({
  webhookTtlMs: 24 * 60 * 60 * 1000,
  webhookSender: nodeWebhookSender(),
  getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
})

const todoCreated = events.registerEvent('todo.created', {
  emitOnly: true,
  inputSchema: z.object({}),
  payloadSchema: z.object({ title: z.string() }),
})

const handler = createMcpHandler(
  () => new McpServer({ name: 'todo', version: '1.0.0' }, { extensions: [events] }),
)

await todoCreated.emit({ data: { title: 'Buy milk' } })
```

Clients use Events only on protocol `2026-07-28`. A 2.5 `Client` needs `versionNegotiation: { mode: 'auto' }`.

## Differences from 2.6

What 2.5 cannot do for the official extension is done here through public APIs:

- A legacy (`2025-11-25`) `initialize` result does not advertise Events.
- `Mcp-Param-*` headers on `events/*` requests are checked against `arguments`. A mismatch is answered with `-32020` inside an HTTP `200`; 2.6 answers HTTP `400`.
- Push delivery is not offered. `events/list` leaves it out and `events/stream` is refused with an `unsupported` error. On 2.5 a push stream cannot be held back for a client that stops reading. Use webhook or poll.

## Migrating to 2.6

Once `@modelcontextprotocol/server` 2.6 is released, import from it instead:

```diff
-import { EventsExtension } from '@mcp-events-bridge/webhook-server'
-import { nodeWebhookSender } from '@mcp-events-bridge/webhook-server/node'
+import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
+import { nodeWebhookSender } from '@modelcontextprotocol/server/ext/events/node'
```

## License

MIT for this package's own code. The bundled SDK code is Apache-2.0; see [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
