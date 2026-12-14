# @mcp-events-bridge/webhook

Temporary webhook-mode polyfill for [MCP Events (SEP-3415)](https://modelcontextprotocol.io/seps/3415-events-extension), matching [typescript-sdk PR #3209](https://github.com/modelcontextprotocol/typescript-sdk/pull/3209) at commit `0652cc374d782b694fe0bbde886c26e871112a7a`.

It can be used independently of the other `mcp-events-bridge` packages and depends only on `@modelcontextprotocol/client` (`>=2.5.0`) as a peer dependency.

## Usage

```ts
import { Client } from '@modelcontextprotocol/client'
import { EventsClientExtension } from '@mcp-events-bridge/webhook'

const events = new EventsClientExtension({
  webhook: { url: 'https://hooks.example.com/mcp/events' },
})

const client = new Client(
  { name: 'my-client', version: '0.0.1' },
  { versionNegotiation: { mode: 'auto' }, extensions: [events] },
)
await client.connect(transport)

const handleWebhook = events.createWebhookHandler()
app.post('/mcp/events', c => handleWebhook(c.req.raw))

const subscription = await events.subscribe({
  name: 'github.push',
  arguments: { repo: 'owner/repo' },
  cursor: savedCursor,
})

for await (const event of subscription) {
  // Pass directly to bridge.publish(event) or process directly
  console.log(event.name, event.data)
}
```

## Drop-in migration

Once PR #3209 is merged and released in `@modelcontextprotocol/client`, replace this package with a single import change:

```diff
-import { EventsClientExtension } from '@mcp-events-bridge/webhook'
+import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
```

No custom APIs are added so application code requires no other changes.

## Polyfill scope

- **Included (PR #3209 webhook mode parity)**: `EventsClientExtension`, `EventsError`, `NoCompatibleDeliveryModeError`, `events/list`, `events/subscribe` (`whsec_` secrets, `secretProvider`, `X-MCP-Subscription-Id`, shared subscriptions, ¾-grant TTL renewal before `refreshBefore`), `events/unsubscribe`, `Mcp-Param-*` headers, `createWebhookHandler()` (Standard Webhooks signature and timestamp verification, verification challenges, `gap` and `terminated` control bodies, `webhook-id` deduplication, backpressure `503`).
- **Omitted intentionally**: `poll` delivery, `push` delivery, custom persistence hooks, and custom non-SDK receiver APIs. Attempting to force `poll`/`push` or subscribe without `webhook` throws `NoCompatibleDeliveryModeError`.

## Delivery acknowledgment notice

Following PR #3209's behavior, `createWebhookHandler()` responds `2xx` once an event is placed into its in-memory queue. Events not yet consumed and persisted by your `for await` loop can be lost if the process exits. See the [security guidance](../../docs/security.md) for persistence considerations.
