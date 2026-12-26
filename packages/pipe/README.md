# @mcp-events-bridge/pipe

Private workspace package for the [internal Events connection](../../docs/architecture.md). Bind one Pipe per verified identity. Creating a Pipe opens no connection.

```ts
import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import { createEventPipe, type EventPipe } from '@mcp-events-bridge/pipe'

const mcpHandler = createMcpHandler(() =>
  new McpServer({ name: 'example', version: '1' }, { extensions: [events] })
)

function createPipe(authInfo: AuthInfo): EventPipe {
  return createEventPipe({
    fetch: request => mcpHandler.fetch(request, { authInfo }),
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
const { protocolEra, eventCount } = await pipe.checkConnection()
```

The check confirms discovery and listing only. Exercise a real subscription to verify delivery. A normal poll needs no prior check.

## Source map

[event-pipe.ts](src/event-pipe.ts) assembles the public methods re-exported by [index.ts](src/index.ts). Each call connects its own SDK client with `createFetchConnector` in [fetch-connector.ts](src/fetch-connector.ts), which sends SDK requests through the injected fetch. A connection is handed out only once connected, and closing it twice closes it once.

- Single calls use `withConnection` in [connection.ts](src/connection.ts), which closes the client in a finally block. The operation's result or error is kept, and a close failure goes to `onError`. [event-pipe.ts](src/event-pipe.ts) runs check and list itself, and [poll.ts](src/poll.ts) runs on that connection. Push keeps its connection instead. Poll and the webhook calls list the event types on each call with [find-event-type.ts](src/find-event-type.ts), then [param-headers.ts](src/param-headers.ts) encodes the declared arguments as headers without contacting the server.
- [push.ts](src/push.ts) keeps its connection open while the iterator is active and closes it on abort, cancellation or the end of the stream. A close failure goes to `onError` here too.
- [webhook.ts](src/webhook.ts) starts and stops webhook subscriptions. The caller supplies the signing secret and Pipe keeps nothing. Receiving webhooks, computing their secrets, and the sender that delivers them in process are in [@mcp-events-bridge/tools](../tools/README.md#webhook-router).

## Standalone delivery

Pipe has no dependency on a framework, Bridge, or a background scheduler. It opens no port. Use a shared server-side EventsExtension. Bind verified AuthInfo in the fetch callback and resolve the principal from it in the extension. A signing secret authenticates webhook deliveries only.

```mermaid
flowchart TB
  App["Caller"] -->|method call| Client
  subgraph Pipe["Standalone Pipe"]
    Client["Events client"] --> Transport["Streamable HTTP transport"]
    Receiver["Webhook receiver"]
  end
  Transport -->|Request| F["Injected fetch"]
  F -->|in-process or HTTP| MCP["MCP Events server"]
  MCP -->|signed POST| Receiver
  Receiver -->|verified delivery| App
  Client -->|poll result or push iterator| App
```

### Push

```ts
const pipe = createPipe(authInfo)
const stream = await pipe.subscribePush({ name: 'todo.created' })
for await (const event of stream) await consume(event)
```

Each call owns an independent client. Migrate earlier `pipe.subscribe(params, signal)` calls to `pipe.subscribePush(params, signal)`. The caller owns cancellation, credential expiry and any restart policy. A dropped stream is reopened through the same fetch callback. If the server answers that with `401`, the loop throws `UnauthorizedError` and the stream ends, so refresh credentials inside the callback to keep it open. A Durable Object can persist subscription parameters and a safe cursor, then reopen with fresh credentials if the source supports replay. An in-process stream cannot migrate between isolates. Arrange for events to reach the same extension as the live stream. WebSocket hibernation does not persist this iterator.

### Webhook without a listener

The client creates a subscription through the same injected fetch used for poll and push. Delivery arrives separately. In this example the server uses `createWebhookRouter` and `createWebhookSender` from `@mcp-events-bridge/tools` to call the receiver in process. A deployed HTTP route can invoke the same receiver.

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

Verification challenges and rejected requests return SDK responses without calling the application. No secret is stored: both sides compute it from the URL and a master secret. [Webhook signing secrets](#webhook-signing-secrets) explains how and why.

```ts
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { createEventPipe } from '@mcp-events-bridge/pipe'
import {
  createWebhookRouter, deriveWebhookSecrets, createWebhookSender, withVerifiedWebhook,
} from '@mcp-events-bridge/tools'

const url = 'https://pipe.invalid/hooks'
const secrets = deriveWebhookSecrets(masterSecret)
const receive = (request: Request) =>
  withVerifiedWebhook(request, secrets.forRequest(request), async verified => {
    // An event, gap or termination. Persist or forward it: 204 is sent once this resolves.
    await acceptOnce(verified.subscriptionId, verified.webhookId, verified)
  })
const router = createWebhookRouter()
router.attach('pipe.invalid', receive)
const events = new EventsExtension({
  getPrincipal,
  webhookTtlMs: 600_000,
  webhookSender: createWebhookSender({ router }),
})
// Register the event types on events before creating the shared handler.
const mcpHandler = createMcpHandler(() =>
  new McpServer({ name: 'example', version: '1' }, { extensions: [events] })
)
const pipe = createEventPipe({
  fetch: request => mcpHandler.fetch(request, { authInfo }),
  onError: reportError,
})
const target = { name: 'todo.created', arguments: {} }
const grant = await pipe.subscribeWebhook(target, { url, secret: await secrets.forUrl(url) })
// Before grant.refreshBefore, call webhook again with the same identity,
// target and URL, supplying the latest processed cursor for replay.
// To remove this subscription:
await pipe.unsubscribeWebhook(target, url)
```

The sender hands POSTs for a host attached to the router to its receiver, keeping the original URL. Other hosts fail closed unless you pass `passthrough`, a secure WebhookSender for real endpoints. Reserve the attached host for this receiver. Do not let untrusted callers select the URL or access the master secret. Apply normal event authorization and associate each returned ID with its authorized recipient. The receiver authenticates delivery, not access to an application's saved data.

### Verification limits in SDK 2.6.0

A single EventsExtension allows **10 verification challenges per hostname in a rolling 60-second window**. The in-process sender is subject to the same limit. All principals using `https://pipe.invalid/hooks` share this budget. Changing the path does not split it. This limits verification attempts, not active subscriptions. Renewals can reuse verification while the extension retains the same principal and exact URL.

Stagger new grants. If the server rejects a request with `data.limit === 'verification'`, wait at least `data.retryAfterMs` milliseconds before retrying. Pipe propagates this error without retrying. Attach only the trusted callback host. For a burst of new consumers, consider push where supported.

### Separate workers

For a public callback, use the public HTTPS URL and a real server-side webhook sender. Mount `app.post('/hooks', c => receive(c.req.raw))` on the receiving worker. No Pipe instance or live client is required there. The receiving worker needs the same master secret as the subscriber. The same receiver works with a local sender in each emitting worker. Follow the [SDK serverless guide](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.6.0/docs/servers/events.md#run-on-serverless-hosts) for durable server-side webhookStore, replay policy and waitUntil(events.settled(...)).

### Lifetime

The SDK unsubscribes by name, arguments and URL. Pipe does not schedule renewals, retry notifications or deduplicate deliveries. `withVerifiedWebhook` returns 204 after success and propagates application errors. The server SDK can retry failed POSTs, so deduplicate by subscriptionId and webhookId. Remove the integration by cancelling streams, unsubscribing webhooks and restoring the original sender.

## Webhook signing secrets

An MCP server signs every webhook with a secret that the subscriber chose, so the receiver can tell it from a forgery. This project **stores no such secret**. It computes one from a master secret and the callback URL each time it needs it.

```
secret = "whsec_" + base64(HMAC-SHA256(master secret, callback URL))
```

```mermaid
sequenceDiagram
  participant P as Subscriber (Pipe)
  participant S as EventsExtension
  participant R as Receiver
  Note over P: compute the secret from the URL
  P->>S: events/subscribe (URL, secret)
  S->>R: signed challenge to the URL
  Note over R: compute the same secret from the URL
  R-->>S: challenge response
  S-->>P: grant
  S->>R: signed event to the URL
  Note over R: compute it again and verify
```

[`deriveWebhookSecrets`](../tools/src/webhook/secrets.ts) does this on both sides.

```ts
const secrets = deriveWebhookSecrets(masterSecret)

await pipe.subscribeWebhook(params, { url, secret: await secrets.forUrl(url) })
// Where the webhook arrives:
withVerifiedWebhook(request, secrets.forRequest(request), receive)
```

Only the way the secret is made differs from the SDK's `generateWebhookSecret`. The `whsec_` format, the signatures, the challenge and the SDK's verification are unchanged.

### Why not generate and store them

The usual way is a random secret per subscription, stored where the receiver can read it. We did that first and dropped it, because the store caused the problems:

| With a store | Computed |
| --- | --- |
| The server sends its challenge **before the subscribe returns**, so the receiver must see the secret at once. On an eventually consistent store such as Workers KV it may not, and the subscribe fails with `401`. | Nothing to wait for |
| A secret is first pending, then moved to its subscription ID, which needs transactions. | One value throughout |
| If the response to a renewal is lost, the server has the new secret and the receiver does not. Deliveries fail once the grace period ends. | A renewal keeps the secret |
| Secrets of ended subscriptions pile up unless something deletes them. | Nothing to delete |

A store pays off when the subscriber and the receiver belong to different parties. Here they are the same application, usually the same process, so they can share one master secret instead.

### What this costs

- **The master secret opens every subscription.** Whoever has it can forge any webhook. A leaked random secret would affect one subscription. An attacker still has to reach the receiver. A public callback URL takes requests from anywhere. A router host such as `*.pipe.invalid` takes them only from your own server, but an authenticated caller may name that host in their own `events/subscribe`. The secret is what stops them from sending their events to someone else's URL, so verify in-process webhooks too.
- **It departs from a recommendation.** The Events specification recommends that client SDKs generate secrets from a random source. It requires `whsec_` and 24 to 64 bytes, which these secrets meet.
- **Secrets do not rotate on renewal.** To replace them, change the master secret. Active subscriptions then fail verification until they are renewed.
- **An ended subscription's secret stays valid for its URL.** The server stops sending and no store holds the secret, but a delivery it signed would still verify.

### Rules

1. Generate the master secret randomly, for example with `openssl rand -base64 32`. Keep it in a secret manager such as `wrangler secret`, never in the repository. `deriveWebhookSecrets` refuses fewer than 32 characters, but cannot tell whether they are random.
2. Use one URL per subscription, for example a hash of the owner in the host and of the event name and arguments in the path. Subscriptions sharing a URL share a secret.
3. Receive on the exact URL you subscribed with. Behind a proxy that rewrites the host or path, `request.url` differs and verification fails.

The server's own `webhookStore` still holds each subscription's secret, since it signs with it. Protect that store like credentials. The SDK deletes the record when the subscription ends.

To receive webhooks in an application that must not know the master secret, generate and store a secret per subscription instead. The [SDK guide](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.6.0/docs/clients/events.md) shows how, and `pipe.webhook` and `withVerifiedWebhook` accept those too.
