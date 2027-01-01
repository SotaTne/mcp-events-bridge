# @mcp-events-polyfill/tools

Lets agents without MCP Events support use your events through ordinary MCP tools.

- [Events bridge](#events-bridge): list, poll and subscribe to the MCP Events of your server. This is the polyfill.
- [Read only by ID](#read-only-by-id): one tool to read events you kept yourself, without MCP Events.
- [Webhook router](#webhook-router): deliver webhooks inside one process.

## Events bridge

Let an agent that does not support MCP Events list, poll and subscribe to them with ordinary tools. Create the bridge once with a way to reach your MCP server, then register its tools on every server instance.

```ts
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { createEventsBridge, registerEventsTools } from '@mcp-events-polyfill/tools'

const events = new EventsExtension({ getPrincipal })
// Register event types on events, including who may see each event.

const mcpHandler = createMcpHandler(() => {
  const server = new McpServer({ name: 'todo', version: '1.0.0' }, { extensions: [events] })
  registerEventsTools(server, bridge)
  return server
})
const bridge = createEventsBridge({
  modes: ['poll'],
  fetch: (request, authInfo) => mcpHandler.fetch(request, { authInfo }),
})
```

`modes` says what the bridge offers: `poll`, and `push` or `webhook` to subscribe. An agent sees only the tools that work with them. It takes either `push` or `webhook` for now, not both. There is an example for each: [poll](../../examples/shopping-list-only-poll/README.md), [webhook](../../examples/shopping-list-only-webhook/README.md) and [push](../../examples/shopping-list-only-push/README.md).

An agent that supports MCP Events sees these tools too. Their descriptions ask it to use MCP Events instead, but the choice is its own.

| Tool | Mode | Input | Result |
| --- | --- | --- | --- |
| events_list | Any | None | Every event type the caller can use, with its schemas |
| events_poll | `poll` | name, and optionally arguments, cursor, maxAgeMs and maxEvents | Events since the cursor and the next cursor |
| events_subscribe | `push`, `webhook` | name, and optionally arguments | The same as events_status, so a second subscription made by mistake shows at once |
| events_status | `push`, `webhook` | None | Every subscription the caller has now, with its delivery mode, `createdAt` and `refreshBefore`. Also `now`, as an agent may not know the time |
| events_unsubscribe | `push`, `webhook` | The name and arguments subscribed with | A confirmation, or an error when there is no such subscription |
| events_read_by_id | `push`, `webhook` | The id from a notification | The stored event |

The first poll starts from now. An event type without replay returns a null cursor and keeps only a short-lived position on the server, so poll it at least every few minutes.

The same operations are available without an `McpServer`:

```ts
// Plain tool definitions for another framework: name, description, JSON Schema and execute,
// which refuses arguments that do not match.
for (const tool of createEventsToolDefinitions(bridge)) register(tool)
// Or direct calls.
await bridge.poll({ name: 'todo.created', cursor }, authInfo)
```

The bridge decides nothing about who may see an event on the server. It forwards the caller's `authInfo`, and your server checks it as it would for a native Events client. So:

- Take `authInfo` from verified credentials, never from tool arguments. `registerEventsTools` uses the one your MCP handler was given.
- Derive the principal in `getPrincipal` per user. OAuth client IDs can be shared by many users, who would then see each other's events.
- Enforce who may see an event in its definition, with `match` or `check`.

### Poll and webhook on serverless hosts

The SDK has two ways to define an event, and each has one part that needs a process that keeps running:

| Event type | `poll` | `webhook` |
| --- | --- | --- |
| With `check` | Works, as it reads from your database | Needs a timer, which stops when the host rests |
| `emitOnly` | Only finds what happened since the process started | Works |

So on such a host, choose one of the two for each event, and turn the other off in its `delivery`. The SDK [knows of this](https://github.com/modelcontextprotocol/typescript-sdk/issues/3394). On a server that keeps running, either way serves every mode.

### Subscribe by push

With `push`, the bridge holds the stream for a caller. It stores each event and has your [connector](#connectors) pass a reference on to the agent.

```ts
const bridge = createEventsBridge({
  modes: ['push'],
  fetch: (request, authInfo) => mcpHandler.fetch(request, { authInfo }),
  principalOf: (authInfo) => userOf(authInfo), // the same value as getPrincipal returns; may be async
  store, // see "The store"; default: up to 1,000 events in this process's memory
  destinationOf: () => undefined, // all agents of a user share their subscriptions
  createConnector: ({ principal }) => ({ sendMessage: ({ text }) => sendToAgentOf(principal, text) }),
  onNotifyFail: (error, message) => retryLater(message),
})

// What events_subscribe, events_status, events_read_by_id and events_unsubscribe do for an agent.
const { refreshBefore } = await bridge.subscribe({ name: 'todo.created' }, authInfo)
const { subscriptions } = await bridge.status(authInfo) // only the caller's own
await bridge.read(id, authInfo) // only the caller's own events
await bridge.unsubscribe({ name: 'todo.created' }, authInfo)
```

Subscribing again with the same name and arguments renews the subscription: it goes on from where it was, with the new credentials. With `push` the connection stays open and uses them when it reconnects. The server is not asked again until then, so have it `terminate` the subscription of a user who loses access. If renewing fails, the call rejects and the subscription goes on as it was. Do so before `refreshBefore` to keep it. That is when the caller's credentials end, or `null` when they have no `expiresAt`.

`onNotifyFail`, `onSubscriptionGap` and `onSubscriptionEnd` are optional, and tell you different things:

| | `onNotifyFail` | `onSubscriptionGap` | `onSubscriptionEnd` | `onError` |
| --- | --- | --- | --- | --- |
| What happened | **One message** could not be sent | **Some events** of the subscription may have been missed | **The subscription** is over | Another failure nobody waits for, such as an event that could not be stored |
| Do more events come? | Yes | Yes | No, until the caller subscribes again | Yes, if the subscription is still there |
| Says whose it is | Yes | Yes | Yes | No |
| What to do | Send the message again. The event is still stored | Leave it out, or tell the agent in your own words | Leave it out, or tell the agent in your own words | Log it |
| When left out | The error goes to `onError` | The connector tells the agent to check how things are now | When the server `terminated` it, the connector tells the agent, and the `error` goes to `onError` | `console.error` |

The bridge does not retry a notification. It waits for `onNotifyFail` before the next event, so queue a retry there rather than wait for it.

`onSubscriptionGap` stands in for the `onGap` of a client that supports MCP Events. It cannot say which events were missed, and sometimes there were none. With `poll` there is no need for it: the agent sees `truncated` in the answer.

`onSubscriptionEnd` runs when no more events will come. The `reason` is one of:

| Reason | When |
| --- | --- |
| `unsubscribed` | The caller unsubscribed |
| `expired` | Only with `push`. The credentials ended. The bridge has no timer, so it notices at the next event, which it drops, or when it reconnects. With a [`cursorStore`](#remember-how-far-each-subscription-got), the event comes after subscribing again |
| `terminated` | The server ended the subscription or refused to go on. `error` says why |

Reconnecting after a dropped connection is not an end, and neither is subscribing again, even when that fails.

**Do not use an event's own `onUnsubscribe` to tell the agent.** The server also runs it for clients that subscribe without the bridge, and nothing in it tells the two apart, so it cannot know whom to tell. It runs on every reconnect too. Keep it for cleaning up the event's source.

Subscriptions live in the process that made them. They end without a report when it stops, so an agent that wants to be sure asks `events_status`. `status` and `unsubscribe` find only those of their own process. Run the push mode in a long-lived process, and use a shared `store` if another process may call `read`.

**With more than one process, send each user to the same one every time**, such as to a Durable Object of their own on Cloudflare Workers. The others answer that there is no subscription, and an agent that then subscribes again gets every event twice. The bridge cannot tell. If you cannot route users that way, use `webhook`, which answers the same from any process.

`events_subscribe` takes no cursor, so an agent cannot replay old events by mistake. A new subscription starts from now, and renewing goes on from where it was. After a restart, both need a [`cursorStore`](#remember-how-far-each-subscription-got) for that. To start elsewhere, call `bridge.subscribe` with a `cursor`. With `push`, unsubscribe first if there is a subscription already: renewing refuses a `cursor` or `maxAgeMs`.

#### Connectors

A connector gets messages to one recipient. Its `sendMessage` receives the `text` to pass on as it is, and an `id`. Resolve once the message is handed over, without waiting for the agent to act on it, as the next event waits.

You do not pass a connector but `createConnector`, which creates one for the recipient it is given. Two questions come up at different times, so there are two functions:

| | `destinationOf(request)` | `createConnector({ principal, destination })` |
| --- | --- | --- |
| Answers | Which of the principal's agents or conversations is asking? | How do messages get there? |
| The agent subscribes, or renews | Runs | Runs, and sends nothing |
| The agent asks for the status, or unsubscribes | Runs, unless `unsubscribe` is given a `destination` | |
| An event comes, or a gap or an end is told | | Runs, and `sendMessage` after it |

The request is long gone when an event comes. So the bridge keeps what `destinationOf` answered with the subscription, and hands it to `createConnector`.

A principal can use several agents, such as Codex and Muse, or two conversations of one. Creating a connector is a function call, so one such function can hand over to others:

```ts
const bridge = createEventsBridge({
  // the options above, and:
  destinationOf({ _meta }) {
    const thread = codexThreadOf(_meta) // a tool call from Codex says which thread it is from
    return thread && `codex:${thread}`
  },
  createConnector: ({ principal, destination }) =>
    destination?.startsWith('codex:')
      ? createCodexConnector(principal, destination) // refuses a thread that is not theirs
      : createMuseConnectorOf(principal),
})

async function createMuseConnectorOf(principal: string): Promise<Connector> {
  const credentials = await db.findMuseCredentials(principal)
  if (!credentials) throw new Error('Register your Muse first: https://example.com/muse')
  return { sendMessage: ({ text }) => sendToMuse(credentials, text) }
}
```

**Throw from `createConnector` when there is no way to reach the recipient.** On subscribing, the agent sees the message of the error, so say what to do, and who has to do it. An agent may look for a file or a setting you name on its own computer. Nothing is subscribed then. Later it goes to `onNotifyFail`. Somebody who is no longer registered can still unsubscribe, ask for the status and read events, as none of these creates a connector.

What to know about `destinationOf`:

- Return `undefined` if you do not tell agents apart: `destinationOf: () => undefined`. All agents of a principal then share their subscriptions.
- The bridge does not look inside the string, but keeps the subscriptions of different destinations apart: one agent unsubscribing does not stop the other, and `events_status` lists only the agent's own.
- Answer the same for the same agent, or it loses sight of its subscriptions. They then go on until they expire or `bridge.unsubscribe` ends them.
- `_meta` can say anything, so look up where to send by `principal`. A destination may only choose among what is theirs.
- It goes into the callback URL of a webhook subscription, so put no secret in it, and keep it short.
- Without an `McpServer`, pass the tool call's `_meta` yourself, after `authInfo`: `bridge.subscribe(params, authInfo, _meta)` or `tool.execute(args, authInfo, _meta)`.
- An event stays with the principal, so any of their agents can read it by its ID.

`bridge.status` lists all of the user's subscriptions, each with its `destination`. So a settings page can show them, and end one whose conversation is long over. Pass on what `status` found:

```ts
const { subscriptions } = await bridge.status(authInfo)
await bridge.unsubscribe(subscriptions[0], authInfo) // or each of them, to end them all
```

To show an agent only its own, as the tools do, keep those whose `destination` is the one `status` answers beside them. `status` asks `destinationOf` for that, with no `_meta` when a page calls it. Answer `undefined` then rather than throw.

#### The store

`store` holds the events until the agent reads them, and remembers which ones the agent was told of. It has one method for each thing the bridge needs, so that each can be a single command to your database:

```ts
const store: BridgeEventStore = {
  async putIfAbsent(key, event) {
    // The update changes nothing, but makes the row come back when it was there already.
    const row = await db.one(
      `INSERT INTO events (key, event) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET key = excluded.key
       RETURNING notified`, // a boolean column, false by default
      [key, JSON.stringify(event)],
    )
    return { notified: row.notified }
  },
  async markNotified(key) {
    await db.query('UPDATE events SET notified = true WHERE key = $1', [key])
  },
  async get(key) {
    const row = await db.oneOrNone('SELECT event FROM events WHERE key = $1', [key])
    return row && JSON.parse(row.event)
  },
}
```

The bridge makes the keys, and keeps users apart in them. Let old events expire.

#### When an event comes twice

The server can send the same event again, for example when it resumes from an older position. The bridge tells the agent only once. It marks an event in the `store` once the connector sent the message, and skips a marked one.

If the process stops before that, or the connector fails, the event is told when it comes again. So nothing is lost, but the agent is told twice in three rare cases:

- The process stopped after sending the message and before marking the event.
- The event came to two processes at once.
- The event came again after the `store` let it go.

The message then has the same `id`. Pass it on as an idempotency key if the other side takes one.

The ID is a hash of the principal, the destination, the event type and arguments they subscribed to, the event's `eventId` and its `data`. So an event that comes to two subscriptions has two IDs. So does one whose `data` changed, as the principal has not seen the new data. A message about a gap or an end always has a new one.

### Subscribe by webhook

With `webhook`, the server remembers the subscriptions, and the bridge keeps nothing in its process. So they outlive the process, and any process can go on with them. That suits serverless and edge hosts. The tools, `createConnector` and the other options are the same as with `push`. Three things are added: a master secret, the server's `webhookStore`, and the sender that hands this bridge its webhooks.

```ts
const bridge = createEventsBridge({
  modes: ['webhook'],
  fetch: (request, authInfo) => mcpHandler.fetch(request, { authInfo }),
  principalOf,
  destinationOf,
  createConnector,
  store, // shared by every process
  webhookMasterSecret, // openssl rand -base64 32
  webhookStore, // the server's, shared by every process
})
const events = new EventsExtension({
  getPrincipal,
  webhookTtlMs: 30 * 24 * 60 * 60 * 1000,
  webhookStore, // shared by every process
  webhookSender: bridge.createWebhookSender({ passthrough: realSender }),
})
```

`passthrough` sends the webhooks of clients that support MCP Events themselves. Leave it out if there are none. No webhook of the bridge touches the network, so there is no route to add.

| | `push` | `webhook` |
| --- | --- | --- |
| Runs in | A long-lived process | Any process |
| After a restart | Subscriptions are gone. With a `cursorStore`, subscribing again goes on from there | They go on |
| `refreshBefore` | When the credentials end | After the server's `webhookTtlMs`, whenever the credentials end |
| When it expires | `onSubscriptionEnd` with `expired` | Nobody is told. The server just stops |
| An event that could not be stored | Goes to `onError`, and comes again. Those after it wait | Goes to `onError`, and comes again. Those after it do not wait |
| Order of events | Kept | Not guaranteed |

`status` finds the caller's subscriptions in the `webhookStore`. The tools `events_subscribe` and `events_status` both ask for it. The bridge never writes to that store. Give both the same one, even an `InMemoryWebhookSubscriptionStore` in a single process, or `status` finds none. `principalOf` must also return the very value `getPrincipal` does. A store that shows a write only after a while shows a new subscription late.

The server's store only has to list everyone's subscriptions, by event type. When there are many, let yours list one user's as well, for example by an indexed query on `principal`, and give that one store to both:

```ts
class DatabaseWebhookStore implements WebhookSubscriptionStoreByPrincipal {
  // get, put, delete and listByName, which the server needs, and:
  async *listWebhookSubscriptionsByPrincipal(principal: string) {
    yield* await this.db.findWebhookSubscriptions({ principal })
  }
}
```

How many subscriptions a user may have is for the server to decide. `maxSubscriptions` counts them in the memory of each process, so where processes come and go it lets more through. To hold a limit there, count in a store every process shares, and throw from the event type's `onSubscribe`.

What each store holds goes away at different times. Let every shared store expire its entries, as nothing here runs in the background to clean up:

| | After an unsubscribe | After it lapses |
| --- | --- | --- |
| The subscription, in the server's `webhookStore` | Deleted | Deleted by the SDK, when its timer fires or it next reads the entry |
| How far it got, in a [`cursorStore`](#remember-how-far-each-subscription-got) | Deleted | Kept, to go on from there |
| The events it brought, in `store` | Kept, as they belong to the user | Kept |

The callback URL says whose subscription it is and to what, in readable form, so it can show up in the server's logs. If principals are email addresses or the like, mind who can read those. So can what `destinationOf` answered. The URL takes 2,048 characters, so very long arguments are refused.

The master secret and the server's `webhookStore` both let someone send events of their own to another user, though never read that user's events. Protect both. Changing the master secret stops the subscriptions made with the old one. `status` no longer shows them, so the agent sees that it has to subscribe again. The server keeps trying to send to the old ones until they expire. See [webhook signing secrets](../pipe/README.md#webhook-signing-secrets).

#### When the `store` is down

An event that cannot be stored is reported to `onError`, and is not lost right away. With `webhook`, the server sends it again after a while. With `push`, the bridge closes the stream and asks the server to go on from before that event. The events after it come later, in order. The waits are the ones the SDK's server uses for webhooks: 5 seconds, 30 seconds, 2 minutes and 5 minutes.

`push` gives up on the event after the fifth failure, or after the first when the event type cannot send anything again (`replay: false`). Then `onSubscriptionGap` is told, and the next event is handed over.

With `webhook`, when nearly all deliveries of a subscription fail for a while, the SDK's server stops sending to it, even once the `store` is back. Subscribing again resumes it, with the events that waited. An agent that renews before `refreshBefore` does so anyway.

#### Remember how far each subscription got

Without a `cursorStore`, a subscription that starts again starts from now, so events since it stopped are lost, and `onSubscriptionGap` may not hear of it. MCP Events leaves it to the client to remember how far it got. Pass a store to pick up where the subscription left off, with `push` as well as `webhook`:

```ts
const bridge = createEventsBridge({
  // the options above, and:
  cursorStore: {
    get: (key) => redis.get(key),
    put: async (key, cursor) => void (await redis.set(key, cursor, { EX: 30 * 24 * 60 * 60 })),
    delete: async (key) => void (await redis.del(key)),
  },
})
```

| What happened | `push` | `webhook` |
| --- | --- | --- |
| The server restarted | The agent has to subscribe again. That brings everything since | Renewing brings everything since |
| The credentials expired, or the subscription lapsed | Subscribing again brings everything since | Subscribing again brings everything since |
| The agent unsubscribed, or the server terminated the subscription | The position is forgotten. Subscribing again starts from now | The same |

The bridge writes to it after every event and on every renewal. How long you keep an entry limits how far back a subscription can go. Nothing makes an agent subscribe again after a restart: with `push` it finds out from `events_status`.

Whether it helps depends on how the server defines the event type:

| Event type | Events from while the server was down |
| --- | --- |
| With `check` | They come |
| `emitOnly` | They are gone with the server's memory. `onSubscriptionGap` is told, sometimes when none were missed |
| `emitOnly` with `replay: false` | They are gone, and nobody is told. A `cursorStore` changes nothing |

An event the subscription already brought can come again, but the agent is [told only once](#when-an-event-comes-twice). Rarely, an event that arrives while you unsubscribe leaves its cursor behind, and the next subscription starts from there.

Without a `cursorStore`, you can still pass a `cursor` to `bridge.subscribe`. It comes before the stored one, and `null` means from now. If the server no longer has the events since then, `onSubscriptionGap` is told.

## Read only by ID

Without MCP Events, keep events of any source with [Core](../core/README.md), and give an agent one tool to read them by ID.

```ts
import { createEventInbox } from '@mcp-events-polyfill/core'
import { registerReadTool } from '@mcp-events-polyfill/tools'

const inbox = createEventInbox({ store, toolName: 'github_events_read_by_id' })
registerReadTool(server, inbox)
```

Register once per server instance. Use a distinct `toolName` for each inbox visible to the agent. The name must match the `tool` field in the reference.

The read-only tool (`readOnlyHint: true`, `idempotentHint: true`, `destructiveHint: false`, `openWorldHint: false`) takes `{ "id": "evt_123" }` and returns the authorized `StoredEvent` in both `content` (JSON text) and `structuredContent` as external data. Missing or expired events return `isError: true` without revealing another user's data. Enforce [access controls](../../docs/security.md) before returning a payload.

This tool does not subscribe to events or implement an Events protocol method.

## Webhook router

The events bridge has this inside. Use it on its own to deliver webhooks to receivers in the same process, with no network. Pass the sender to the EventsExtension you create, since the SDK fixes the sender at construction. Attach receivers later.

```ts
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { createWebhookRouter, createWebhookSender } from '@mcp-events-polyfill/tools'

const router = createWebhookRouter()
const events = new EventsExtension({
  getPrincipal,
  webhookTtlMs: 600_000,
  webhookSender: createWebhookSender({ router, passthrough: realSender }),
})
const detach = router.attach('*.pipe.invalid', receive)
```

The router stands in for the network and routes by host only, using a [URLPattern](https://developer.mozilla.org/docs/Web/API/URLPattern) hostname. `*.pipe.invalid` matches every subdomain and `:id.pipe.invalid` one label. The first attached match wins, as in Hono or Express routes. A second receiver for the same pattern throws. URLPattern needs Node 24 or later.

The receiver gets what the pattern captured as its second argument, lowercased, as with route parameters in Hono.

```ts
router.attach(':id.pipe.invalid', async (request, { params }) => {
  // https://abc.pipe.invalid/hooks → params.id === 'abc'. A `*` capture is params[0].
  return receive(request)
})
```

The receiver gets the original URL and must verify the request itself. `withVerifiedWebhook` does that: it answers challenges, refuses bad signatures and passes on only what was verified.

```ts
router.attach(':owner.pipe.invalid', (request, { params }) =>
  withVerifiedWebhook(request, secrets.forRequest(request), async verified => {
    if (verified.kind === 'event') await save(params.owner, verified.event)
    // Otherwise 'gap' (events may be missing) or 'terminated' (the server ended it).
  }),
)
```

It answers 204 once the callback resolves. If the callback throws, the server retries, so skip a `webhookId` already processed. This needs `@modelcontextprotocol/client` installed alongside the server SDK.

`secrets` computes each webhook's signing secret from its URL and one master secret, so there is no secret to store. Subscribe with the same object. See [webhook signing secrets](../pipe/README.md#webhook-signing-secrets) for the reasons and the rules.

```ts
const secrets = deriveWebhookSecrets(masterSecret)
const secret = await secrets.forUrl(url) // goes into events/subscribe
```

A host with no receiver goes to `passthrough`, or fails as `connection_refused` without it. The server then retries, so a receiver attached after a restart still receives redeliveries. The router stores nothing. A receiver that throws also counts as refused.
