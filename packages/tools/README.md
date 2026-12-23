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

Let an agent that does not support MCP Events list, poll and subscribe to them with ordinary tools. Create the bridge once with a way to reach your MCP server, then register its tools on every server instance.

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

`modes` says what the bridge offers: `poll`, `push` or both. It decides the tools and the options.

| Tool | Mode | Input | Result |
| --- | --- | --- | --- |
| events_list | Any | None | Every event type the caller can use, with its schemas |
| events_poll | poll | name, and optionally arguments, cursor, maxAgeMs and maxEvents | Events since the cursor and the next cursor |
| events_subscribe | push | name, and optionally arguments, cursor and maxAgeMs | `refreshBefore`, when the subscription ends |
| events_unsubscribe | push | name, and the arguments subscribed with | Confirmation |
| events_fetch | push | id | The stored event |

The first poll starts from now. An event type without replay returns a null cursor and keeps only a short-lived position on the server, so poll it at least every few minutes.

The same operations are available without an `McpServer`:

```ts
// Plain tool definitions for another framework: name, description, JSON Schema and execute.
for (const tool of createEventToolDefinitions(bridge)) register(tool)
// Or direct calls.
await bridge.poll({ name: 'todo.created', cursor }, authInfo)
```

The bridge decides nothing about who may see an event on the server. It forwards the caller's `authInfo`, and your server checks it as it would for a native Events client. So:

- Take `authInfo` from verified credentials, never from tool arguments. `registerEventsTools` uses the one your handler was given.
- Derive the principal in `getPrincipal` per user. OAuth client IDs can be shared by many users, who would then see each other's events.
- Enforce who may see an event in its definition, with `match` or `check`.

### Subscribe by push

With `push`, the bridge holds the stream for the agent. It stores each event and hands you a reference to pass on. The agent reads the event with `events_fetch`.

```ts
const bridge = createEventsBridge({
  modes: ['push'],
  fetch: (request, authInfo) => handler.fetch(request, { authInfo }),
  principalOf: (authInfo) => userOf(authInfo), // the same user as getPrincipal returns
  store, // an EventStore; default: this process's memory
  onPublish: (ref, { principal }) => notify(principal, formatEventRef(ref)),
  onPublishFail: (error, { principal, ref }) => retryLater(principal, ref),
  onSubscriptionEnd: ({ principal, name, reason }) => {
    if (reason === 'terminated') return notify(principal, `No more ${name} events`)
  },
})
```

`onPublishFail` and `onSubscriptionEnd` answer different questions:

| | `onPublishFail` | `onSubscriptionEnd` |
| --- | --- | --- |
| What happened | **One notification** failed | **The subscription** is over |
| Do more events come? | Yes, it goes on with the next one | No, until the agent subscribes again |
| What you get | `error`, `principal`, and the `ref` of the stored event | `principal`, `name`, `arguments` and `reason` |
| What to do | Send that `ref` again | Tell the principal, if the reason calls for it |
| Left out | The error goes to `onError` | Nothing is reported |

`onError` gets what is left: a connection that is being retried, events that may have been missed, or an event that could not be stored and so has no `ref`.

The `reason` is one of:

| Reason | When |
| --- | --- |
| `unsubscribed` | The agent called `events_unsubscribe` |
| `expired` | The `expiresAt` of the caller's `authInfo` passed. The bridge has no timer, so it notices at the next event, which it drops, or when it reconnects |
| `terminated` | The server ended the subscription or refused to go on. `error` says why |

Reconnecting after a dropped connection is not an end. Neither is subscribing again with the same name and arguments, which replaces the subscription, goes on from where it was and takes the new credentials. That is how an agent keeps one beyond `refreshBefore`, which is `null` when the credentials have no `expiresAt`.

**Do not use an event's own `onUnsubscribe` to tell the agent.** The server also runs it for clients that subscribe without the bridge, and nothing in it tells the two apart, so it cannot know whom to tell. It runs on every reconnect too. Keep it for cleaning up the event's source.

Subscriptions live in the process that made them. They end without a report when it stops, and `events_unsubscribe` finds only those of its own process. Run the push mode in a long-lived process, and use a shared `store` if another process may serve `events_fetch`.
