# @mcp-events-bridge/pipe

Private workspace package for the [internal Events connection](../../docs/architecture.md). Bind one Pipe per verified identity. Creating a Pipe opens no connection.

```ts
import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import { createEventPipe, type EventPipe } from '@mcp-events-bridge/pipe'

const handler = createMcpHandler(() =>
  new McpServer({ name: 'example', version: '1' }, { extensions: [events] })
)

function createPipe(authInfo: AuthInfo): EventPipe {
  return createEventPipe({
    fetch: request => handler.fetch(request, { authInfo }),
    onError: reportError,
  })
}
```

Share the handler across callers. The fetch callback receives a Request for a synthetic URL. Route it to a trusted handler or rewrite the URL to a fixed MCP endpoint and supply credentials there. See [Hono on Node](../../tests/pipe/hono/tests/http.test.ts) and [Durable Objects](../../tests/pipe/workers/README.md).

- list(params) and poll(params) close their clients on return.
- push(params, signal?) returns a push iterator. Consume it in a for-await loop or call cancel(). Breaking out closes the client. Abort the signal to interrupt setup.

The caller manages identity expiry and decides what to store or deliver. This package has no core or tools dependency.

## Design principle: keep each call independent

The pipe keeps no cache or cursor across calls. The application owns the shared EventsExtension and the SDK manages its leases and replay buffers. Callers pass the cursor back when polling. Only a live push subscription needs a long-lived client.

Each poll opens one temporary client, calls `events/list` with the caller’s identity, builds parameter headers from the current descriptor and arguments, then sends `events/poll` once. An earlier list or check has no effect. If listing fails, the pipe stops before polling. A poll error goes straight to the caller.

This costs a full listing on each poll, including for events without parameter headers. Local handlers keep requests in process. Large registries still incur serialization and schema processing costs.

## Check a connection

Run this explicitly at startup or in a diagnostic. Each check opens a temporary SDK client, negotiates the protocol, calls Events list with the supplied identity and closes the client. It never starts a subscription or consumes an event. `eventCount` includes all descriptors returned across pages by the SDK for this caller. An empty registry is a successful check. Connection and listing errors reject the promise.

```ts
const pipe = createPipe(authInfo)
const { protocolEra, eventCount } = await pipe.check()
```

The check confirms discovery and listing only. Exercise a real subscription to verify delivery. A normal poll needs no prior check.

## Source map

[pipe.ts](src/pipe.ts) assembles the public methods re-exported by [index.ts](src/index.ts). Each call connects its own SDK client with `createFetchConnect` in [fetch-connection.ts](src/fetch-connection.ts), which sends SDK requests through the injected fetch. A connection is handed out only once connected, and closing it twice closes it once.

- Single calls use `withConnection` in [connection.ts](src/connection.ts), which closes the client in a finally block. The operation's result or error is kept, and a close failure goes to `onError`. [pipe.ts](src/pipe.ts) runs check and list itself, and [poll.ts](src/poll.ts) runs on that connection. Push keeps its connection instead. Poll and the webhook calls list the event types on each call with [find-event.ts](src/find-event.ts), then [param-headers.ts](src/param-headers.ts) encodes the declared arguments as headers without contacting the server.
- [push.ts](src/push.ts) keeps its connection open while the iterator is active and closes it on abort, cancellation or the end of the stream. A close failure goes to `onError` here too.
- [webhook/subscription.ts](src/webhook/subscription.ts) starts and stops webhook subscriptions, preparing the signing secret before the request and binding or discarding it after. [secret-store.ts](src/webhook/secret-store.ts) defines the secret store, and [secrets.ts](src/webhook/secrets.ts) implements it with the key rotation in [rotation.ts](src/webhook/rotation.ts). [records.ts](src/webhook/records.ts) reads and writes typed records on [storage.ts](src/webhook/storage.ts), which holds only strings. Pipe only sends requests. Receiving webhooks, and the sender that delivers them in process, are in [@mcp-events-bridge/tools](../tools/README.md#webhook-inbox).

## Standalone delivery

Pipe has no dependency on a framework, Bridge, or a background scheduler. It opens no port. Use a shared server-side EventsExtension. Bind verified AuthInfo in the fetch callback and resolve the principal from it in the extension. A signing secret authenticates webhook deliveries only.

```mermaid
flowchart TB
  App["Caller"] -->|method call| Client
  subgraph Pipe["Standalone Pipe"]
    Client["Events client"] --> Transport["Streamable HTTP transport"]
    Receiver["Webhook handler"]
  end
  Transport -->|Request| F["Injected fetch"]
  F -->|local handler or HTTP| MCP["MCP Events server"]
  MCP -->|signed POST| Receiver
  Receiver -->|verified delivery| App
  Client -->|poll result or push iterator| App
```

### Push

```ts
const pipe = createPipe(authInfo)
const stream = await pipe.push({ name: 'todo.created' })
for await (const event of stream) await consume(event)
```

Each call owns an independent client. Migrate earlier `pipe.subscribe(params, signal)` calls to `pipe.push(params, signal)`. The caller owns cancellation, credential expiry and any restart policy. A Durable Object can persist subscription parameters and a safe cursor, then reopen with fresh credentials if the source supports replay. An in-process stream cannot migrate between isolates. Arrange for events to reach the same extension as the live stream. WebSocket hibernation does not persist this iterator.

### Webhook without a listener

The client creates a subscription through the same injected fetch used for poll and push. Delivery arrives separately. In this example the server uses `createWebhookInbox` and `createWebhookSender` from `@mcp-events-bridge/tools` to call the receiver in process. A deployed HTTP route can invoke the same receiver.

```mermaid
sequenceDiagram
  participant P as Pipe client
  participant K as App secret store
  participant E as MCP server
  participant R as Receiver
  participant A as Application
  P->>K: Prepare pending key
  P->>E: Subscribe with URL and key
  E->>R: Signed verification challenge
  R->>K: Read pending keys
  R-->>E: Challenge response
  E-->>P: Grant with subscription ID
  P->>K: Bind key to ID
  P->>P: Close temporary client
  E->>R: Signed delivery
  R->>K: Look up keys by ID
  R->>A: Accept verified delivery
  A-->>R: Completed
  R-->>E: HTTP 204
```

Verification challenges and rejected requests return SDK responses without calling the application. The store must be accessible to both sides of the receiver setup.

```ts
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { createEventPipe, createMemoryWebhookSecrets } from '@mcp-events-bridge/pipe'
import {
  createWebhookInbox, createWebhookSender, withVerifiedWebhook,
} from '@mcp-events-bridge/tools'

const url = 'https://pipe.invalid/hooks'
const secrets = createMemoryWebhookSecrets()
const receive = (request: Request) =>
  withVerifiedWebhook(request, secrets, async verified => {
    // An event, gap or termination. Persist or forward it: 204 is sent once this resolves.
    await acceptOnce(verified.subscriptionId, verified.webhookId, verified)
  })
const inbox = createWebhookInbox()
inbox.attach('pipe.invalid', receive)
const events = new EventsExtension({
  getPrincipal,
  webhookTtlMs: 600_000,
  webhookSender: createWebhookSender({ inbox }),
})
// Register the event types on events before creating the shared handler.
const handler = createMcpHandler(() =>
  new McpServer({ name: 'example', version: '1' }, { extensions: [events] })
)
const pipe = createEventPipe({
  fetch: request => handler.fetch(request, { authInfo }),
  onError: reportError,
})
const target = { name: 'todo.created', arguments: {} }
const grant = await pipe.webhook(target, { url, secrets })
// Before grant.refreshBefore, call webhook again with the same identity,
// target and URL, supplying the latest processed cursor for replay.
// To remove this subscription:
await pipe.unsubscribeWebhook(target, url)
// Its key expires on its own. To drop it now: await secrets.delete(grant.id)
```

The sender hands POSTs for a host attached to the inbox to its receiver, keeping the original URL. Other hosts fail closed unless you pass `passthrough`, a secure WebhookSender for real endpoints. Reserve the attached host for this receiver. Do not let untrusted callers select the URL or access signing secrets. Apply normal event authorization and associate each returned ID with its authorized recipient. The receiver authenticates delivery, not access to an application's saved data.

### Verification limits in SDK 2.6.0

A single EventsExtension allows **10 verification challenges per hostname in a rolling 60-second window**. The in-process sender is subject to the same limit. All principals using `https://pipe.invalid/hooks` share this budget. Changing the path does not split it. This limits verification attempts, not active subscriptions. Renewals can reuse verification while the extension retains the same principal and exact URL.

Stagger new grants. If the server rejects a request with `data.limit === 'verification'`, wait at least `data.retryAfterMs` milliseconds before retrying. Pipe propagates this error without retrying. Attach only the trusted callback host. For a burst of new consumers, consider push where supported.

### Grant succeeded but key storage failed

If `secrets.bind` fails after the server issues a grant, `pipe.webhook` rejects with `WebhookBindError`. Its `subscriptionId` identifies the server grant and `cause` is the storage error. The server may still deliver until expiry. Without a bound key the receiver cannot verify those events. Pipe attempts to discard the pending secret. If cleanup also fails, the rejection is an `AggregateError` containing the original failure first and the cleanup error second. It does not cancel the grant automatically, since a renewal can share an existing ID.

After storage recovers, subscribe again with the same identity, target and URL, or explicitly call `pipe.unsubscribeWebhook(target, url)` if you no longer need the subscription. Check for missed events and use replay if supported.

### Separate workers

For a public callback, use the public HTTPS URL and a real server-side webhook sender. Mount `app.post('/hooks', c => receive(c.req.raw))` on the receiving worker. No Pipe instance or live client is required there. The same receiver works with a local sender in each emitting worker. Follow the [SDK serverless guide](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.6.0/docs/servers/events.md#run-on-serverless-hosts) for durable server-side webhookStore, replay policy and waitUntil(events.settled(...)).

### External secret storage

Use the same protected storage namespace for the subscribing client and the receiver. Each can construct its own helper.

```ts
import { createWebhookSecrets } from '@mcp-events-bridge/pipe'

const secrets = createWebhookSecrets({ storage, pendingTtlMs: 300_000 })
// The receiver passes the same store: withVerifiedWebhook(request, secrets, handle)
await pipe.webhook(target, { url, secrets })
```

The [DO Storage example](../../tests/pipe/workers/app/storage.ts) implements `TransactionalStorage`. The adapter must serialize conflicting transactions, roll back failed callbacks and make commits immediately visible to other readers. A callback wrapper over eventually consistent KV does not meet this contract. Within a transaction, `list(prefix)` returns **all key/value pairs** for the prefix, including all pages.

Each pending key uses `pending:<SHA-256 hex of secret>`. The digest keeps the raw secret out of key names. Values still contain secrets and require protected storage. Pending entries expire after five minutes by default. Choose a TTL longer than the subscription handshake. Binding writes `subscription:<id>` and deletes the pending key in one transaction. Rotation retains the preceding key for a separate five-minute grace period.

A subscription's keys are valid until its `refreshBefore` plus ten minutes, for deliveries the server retries late. Each renewal moves that time, and unsubscribing or abandoning a subscription lets it pass. Expired keys never verify a delivery, even while still stored. Keys of a subscription granted without expiry (`refreshBefore: null`) stay until `secrets.delete(id)`. EventsExtension always sets an expiry.

`put(key, value, expiresAt)` tells the storage when an entry stops being used, and **deleting it is the storage's job**, or old secrets pile up. Pass the time to a database that expires entries itself, or delete expired rows on write. The DO Storage example does the latter, since Durable Objects have no expiry. `createMemoryWebhookSecrets` does it for you.

Alternatively, implement WebhookSecretStore directly. Keep it scoped to one trusted issuer and callback. The SDK reads pending keys for challenges and bound keys for signed messages. Prepare must be visible before the subscribe request. Bind must atomically replace the pending entry with the current key, retaining the previous key during rotation. Serialize updates for the same principal, URL, event and arguments. Expire abandoned pending entries. Keep keys through in-flight deliveries and termination, then delete them: `bind` receives `refreshBefore` for this. `createMemoryWebhookSecrets({ pendingTtlMs })` runs the same logic on an in-process map, for a single process.

The SDK unsubscribes by name, arguments and URL. Pipe does not schedule renewals, retry notifications or deduplicate deliveries. `withVerifiedWebhook` returns 204 after success and propagates application errors. The server SDK can retry failed POSTs, so deduplicate by subscriptionId and webhookId. Remove the integration by cancelling streams, unsubscribing webhooks and restoring the original sender.
