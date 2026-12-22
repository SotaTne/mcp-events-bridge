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
- [webhook/subscription.ts](src/webhook/subscription.ts) starts and stops webhook subscriptions. The caller supplies the signing secret and Pipe keeps nothing. Receiving webhooks, computing their secrets, and the sender that delivers them in process are in [@mcp-events-bridge/tools](../tools/README.md#webhook-inbox).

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
  participant E as MCP server
  participant R as Receiver
  participant A as Application
  Note over P: Compute the secret from the URL
  P->>E: Subscribe with URL and secret
  E->>R: Signed verification challenge
  Note over R: Compute the same secret from the URL
  R-->>E: Challenge response
  E-->>P: Grant with subscription ID
  P->>P: Close temporary client
  E->>R: Signed delivery
  R->>A: Accept verified delivery
  A-->>R: Completed
  R-->>E: HTTP 204
```

Verification challenges and rejected requests return SDK responses without calling the application. No secret is stored: both sides compute it from the URL and a master secret. [Webhook signing secrets](../../docs/webhook-secrets.md) explains how and why.

```ts
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { createEventPipe } from '@mcp-events-bridge/pipe'
import {
  createWebhookInbox, createWebhookSecrets, createWebhookSender, withVerifiedWebhook,
} from '@mcp-events-bridge/tools'

const url = 'https://pipe.invalid/hooks'
const secrets = createWebhookSecrets(masterSecret)
const receive = (request: Request) =>
  withVerifiedWebhook(request, secrets.forRequest(request), async verified => {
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
const grant = await pipe.webhook(target, { url, secret: await secrets.forUrl(url) })
// Before grant.refreshBefore, call webhook again with the same identity,
// target and URL, supplying the latest processed cursor for replay.
// To remove this subscription:
await pipe.unsubscribeWebhook(target, url)
```

The sender hands POSTs for a host attached to the inbox to its receiver, keeping the original URL. Other hosts fail closed unless you pass `passthrough`, a secure WebhookSender for real endpoints. Reserve the attached host for this receiver. Do not let untrusted callers select the URL or access the master secret. Apply normal event authorization and associate each returned ID with its authorized recipient. The receiver authenticates delivery, not access to an application's saved data.

### Verification limits in SDK 2.6.0

A single EventsExtension allows **10 verification challenges per hostname in a rolling 60-second window**. The in-process sender is subject to the same limit. All principals using `https://pipe.invalid/hooks` share this budget. Changing the path does not split it. This limits verification attempts, not active subscriptions. Renewals can reuse verification while the extension retains the same principal and exact URL.

Stagger new grants. If the server rejects a request with `data.limit === 'verification'`, wait at least `data.retryAfterMs` milliseconds before retrying. Pipe propagates this error without retrying. Attach only the trusted callback host. For a burst of new consumers, consider push where supported.

### Separate workers

For a public callback, use the public HTTPS URL and a real server-side webhook sender. Mount `app.post('/hooks', c => receive(c.req.raw))` on the receiving worker. No Pipe instance or live client is required there. The receiving worker needs the same master secret as the subscriber. The same receiver works with a local sender in each emitting worker. Follow the [SDK serverless guide](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.6.0/docs/servers/events.md#run-on-serverless-hosts) for durable server-side webhookStore, replay policy and waitUntil(events.settled(...)).

### Lifetime

The SDK unsubscribes by name, arguments and URL. Pipe does not schedule renewals, retry notifications or deduplicate deliveries. `withVerifiedWebhook` returns 204 after success and propagates application errors. The server SDK can retry failed POSTs, so deduplicate by subscriptionId and webhookId. Remove the integration by cancelling streams, unsubscribing webhooks and restoring the original sender.
