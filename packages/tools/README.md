# @mcp-events-bridge/tools

## Fetch only

Add an ordinary MCP tool to an existing server.

```ts
import { createBridge } from '@mcp-events-bridge/core'
import { registerTools } from '@mcp-events-bridge/tools'

const bridge = createBridge({ store, toolName: 'github_events_fetch' })
registerTools(server, bridge)
```

Register once per server instance. Use a distinct `toolName` for each bridge visible to the agent. The name must match the `tool` field in the reference.

The read-only tool (`readOnlyHint: true`, `idempotentHint: true`, `destructiveHint: false`, `openWorldHint: false`) takes `{ "id": "evt_123" }` and returns the authorized `StoredEvent` in both `content` (JSON text) and `structuredContent` as external data. Missing or expired events return `isError: true` without revealing another user's data. Enforce [access controls](../../docs/security.md) before returning a payload.

This tool does not subscribe to events or implement an Events protocol method.

## Webhook inbox

Deliver webhooks to handlers in the same process, with no network. Pass the sender to the EventsExtension you create, since the SDK fixes the sender at construction. Attach handlers later.

```ts
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { createWebhookInbox, createWebhookSender } from '@mcp-events-bridge/tools'

const inbox = createWebhookInbox()
const events = new EventsExtension({
  getPrincipal,
  webhookTtlMs: 600_000,
  webhookSender: createWebhookSender({ inbox, passthrough: realSender }),
})
const detach = inbox.attach('*.pipe.invalid', receive)
```

The inbox stands in for the network and routes by host only, using a [URLPattern](https://developer.mozilla.org/docs/Web/API/URLPattern) hostname. `*.pipe.invalid` matches every subdomain and `:id.pipe.invalid` one label. The first attached match wins, as in Hono or Express routes. A second handler for the same pattern throws. URLPattern needs Node 24 or later.

The handler gets what the pattern captured as its second argument, lowercased, as with route parameters in Hono.

```ts
inbox.attach(':id.pipe.invalid', async (request, { params }) => {
  // https://abc.pipe.invalid/hooks → params.id === 'abc'. A `*` capture is params[0].
  return receive(request)
})
```

The handler gets the original URL and must verify the request itself. `withVerifiedWebhook` does that: it answers challenges, refuses bad signatures and passes on only what was verified.

```ts
inbox.attach(':owner.pipe.invalid', (request, { params }) =>
  withVerifiedWebhook(request, secrets.forRequest(request), async verified => {
    if (verified.kind === 'event') await save(params.owner, verified.event)
    // Otherwise 'gap' (events may be missing) or 'terminated' (the server ended it).
  }),
)
```

It answers 204 once the callback resolves. If the callback throws, the server retries, so skip a `webhookId` already processed. This needs `@modelcontextprotocol/client` installed alongside the server SDK.

`secrets` computes each webhook's signing secret from its URL and one master secret, so there is no secret to store. Subscribe with the same object. See [webhook signing secrets](../pipe/README.md#webhook-signing-secrets) for the reasons and the rules.

```ts
const secrets = createWebhookSecrets(masterSecret)
const secret = await secrets.forUrl(url) // goes into events/subscribe
```

A host with no handler goes to `passthrough`, or fails as `connection_refused` without it. The server then retries, so a handler attached after a restart still receives redeliveries. The inbox stores nothing. A handler that throws also counts as refused.

## Events bridge

Let an agent that does not support MCP Events use them through ordinary tools. Create the bridge once with a way to reach your MCP server, then register its tools on every server instance.

```ts
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { createEventsBridge, registerEventsTools } from '@mcp-events-bridge/tools'

const events = new EventsExtension({ getPrincipal })
// Register event types on events, including who may see each event.

const handler = createMcpHandler(() => {
  const server = new McpServer({ name: 'todo', version: '1.0.0' }, { extensions: [events] })
  registerEventsTools(server, bridge)
  return server
})
const bridge = createEventsBridge({
  modes: ['poll'],
  fetch: (request, authInfo) => handler.fetch(request, { authInfo }),
})
```

### Modes

Choose at least one, in any combination. The modes decide which options you must give, which operations the bridge has and which tools the agent sees. The types check all three.

| Mode | Suits | Options | Tools besides `events_list` |
| --- | --- | --- | --- |
| `poll` | Any server | None | `events_poll` |
| `push` | One long-running process | `principalOf`, `store`, `onPublish` | `events_subscribe`, `events_unsubscribe`, `events_fetch` |
| `webhook` | Any server, including serverless and several replicas | The same, and `webhook` | The same |

`push` and `webhook` look the same to the agent: it subscribes, you notify it with a reference, and it reads the event with `events_fetch`. Changing from one to the other changes only the setup.

```ts
import { createMemoryStore, formatEventRef } from '@mcp-events-bridge/core'

const subscribing = {
  principalOf: (authInfo) => userIdOf(authInfo), // yours, the same user as getPrincipal
  store: createMemoryStore(), // use a shared one with several processes
  onPublish: (ref, { principal }) => notify(principal, formatEventRef(ref)),
}

createEventsBridge({ modes: ['push'], fetch, ...subscribing })

// Webhooks also need the inbox that your EventsExtension sends to.
const inbox = createWebhookInbox()
const events = new EventsExtension({
  getPrincipal,
  webhookTtlMs: 7 * 24 * 60 * 60 * 1000, // how long a subscription lasts without renewal
  webhookSender: createWebhookSender({ inbox }),
  webhookStore, // use a shared one with several processes
})
createEventsBridge({
  modes: ['webhook'],
  fetch,
  ...subscribing,
  webhook: { inbox, masterSecret },
})
```

With both `push` and `webhook`, a subscription uses the one written first that the event type offers. `events_subscribe` then also takes `delivery` to ask for the other. The argument follows the SDK client's `subscribe()`, not the wire format of `events/subscribe`: the callback URL and secret are never the agent's to choose.

### Tools

| Tool | Input | Result |
| --- | --- | --- |
| events_list | None | The event types the caller can use in these modes, with their schemas |
| events_poll | name, and optionally arguments, cursor, maxAgeMs and maxEvents | Events since the cursor and the next cursor |
| events_subscribe | name, and optionally arguments, cursor, maxAgeMs and delivery | name, delivery and refreshBefore |
| events_unsubscribe | The same name and arguments | name and inactive status |
| events_fetch | The ID from the notification | The stored event |

The same operations are available without an `McpServer`:

```ts
// Plain tool definitions for another framework: name, description, JSON Schema and execute.
for (const tool of createEventToolDefinitions(bridge)) register(tool)
// Or direct calls.
await bridge.poll({ name: 'todo.created', cursor }, authInfo)
```

The first poll starts from now. An event type without replay returns a null cursor and keeps only a short-lived position on the server, so poll it at least every few minutes.

### How a subscription lives

- **One per user, event type and arguments.** Subscribing again renews it, or replaces it when the delivery differs. The agent is not told twice.
- **It ends at `refreshBefore`** unless renewed. The bridge does not renew by itself, since that needs the user's credentials. A webhook lasts for your `webhookTtlMs`, so choose it to match how often your users come back. A push stream lasts until `authInfo.expiresAt`, or until the process stops.
- **Webhooks survive a restart**, and any process with the same `masterSecret` and stores can receive them. A push stream belongs to its process. After a restart, subscribe again. With `push`, unsubscribing reaches only the process that holds the stream.
- **If `onPublish` throws**, the server sends a webhook again, so the same event may be stored and announced twice. Compare `eventId` to tell. A push event is reported to `onError` and not repeated.
- **`onError` also hears** when the server ends a subscription and when events may have been missed.
- **At shutdown, call `await bridge.close()`.** It ends push streams and stops receiving webhooks here. Webhook subscriptions stay on the server.

### Security

The server checks access as it would for a native Events client. The bridge forwards the caller's `authInfo` and keeps each user's events apart in the store, so another user's ID reads nothing.

- Take `authInfo` from verified credentials, never from tool arguments. `registerEventsTools` uses the one your handler was given.
- Derive the principal per user, the same way in `getPrincipal` and `principalOf`. OAuth client IDs can be shared by many users, who would then see each other's events.
- Enforce who may see an event in its definition, with `match` or `check`.
- The webhook callback URL contains the principal, protected by the signature. It goes no further than your `EventsExtension`, its `webhookStore` and its error messages. Use an opaque user ID if those are logged.
- Keep `masterSecret` like a password. See [webhook signing secrets](../pipe/README.md#webhook-signing-secrets).
