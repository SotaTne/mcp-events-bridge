# @mcp-events-bridge/pipe

Private workspace package for the [internal Events connection](../../docs/architecture.md). Import createEventPipe from this package and pass a shared SDK 2.6 EventsExtension and a non-throwing error reporter. Each call needs verified AuthInfo.

- list(params, auth) and poll(params, auth) close their clients on return.
- push(params, auth, signal?) (also available as subscribe) returns a push iterator. Consume it in a for-await loop or call cancel(). Breaking out closes the client. Abort the signal to interrupt setup.

The caller manages identity expiry and decides what to store or deliver. This package has no core or tools dependency.

## Design principle: keep each call independent

The pipe keeps no cache or cursor across calls. The application owns the shared EventsExtension and the SDK manages its leases and replay buffers. Callers pass the cursor back when polling. Only a live push subscription needs a long-lived client.

Each poll opens one temporary client, calls `events/list` with the caller’s identity, builds parameter headers from the current descriptor and arguments, then sends `events/poll` once. An earlier list or check has no effect. If listing fails, the pipe stops before polling. A poll error goes straight to the caller.

This costs a full listing on each poll, including for events without parameter headers. The requests stay in process. Large registries still incur serialization and schema processing costs.

## Check a connection

Run this explicitly at startup or in a diagnostic. Each check opens a temporary SDK client, negotiates the protocol, calls Events list with the supplied identity and closes the client. It never starts a subscription or consumes an event. An empty registry is a successful check. Connection and listing errors reject the promise.

```ts
const pipe = createEventPipe(events, reportError)
const { protocolEra, eventCount } = await pipe.check(authInfo)
```

The check confirms discovery and listing only. Exercise a real subscription to verify delivery. A normal poll needs no prior check.

## Source map

[pipe.ts](src/pipe.ts) assembles the public methods re-exported by [index.ts](src/index.ts). [connection.ts](src/connection.ts) owns the local handler and creates an authenticated SDK client for each operation.

- Single calls use `once`, which closes the client in a finally block. [poll.ts](src/poll.ts) looks up the current descriptor for each poll. [param-headers.ts](src/param-headers.ts) encodes values for each request.
- [push.ts](src/push.ts) keeps its client open while the iterator is active and handles abort, cancellation and cleanup.
- [webhook/subscription.ts](src/webhook/subscription.ts) starts and stops webhook subscriptions. [delivery.ts](src/webhook/delivery.ts) handles delivery and [secrets.ts](src/webhook/secrets.ts) defines the signing secret store.

## Standalone delivery

Pipe has no dependency on a framework, Bridge, or a background scheduler. It opens no port. Use a shared server-side EventsExtension. Pass verified AuthInfo for each operation and resolve the principal from it in the extension. A signing secret authenticates webhook deliveries only.

```mermaid
flowchart LR
  Pipe -->|local MCP requests| EventsExtension
  EventsExtension -->|push| Stream[Caller-owned iterator]
  EventsExtension -->|signed POST| Sender
  Sender -->|exact callback URL| Receiver
  Sender -->|other destinations| External[Optional external sender]
  Receiver -->|verified delivery| App
  Pipe -->|prepare and bind| Secrets[(Receiver secrets)]
  Receiver -->|read| Secrets
```

### Push

```ts
const pipe = createEventPipe({ events, onError: reportError })
const stream = await pipe.push({ name: 'todo.created' }, authInfo)
for await (const event of stream) await consume(event)
```

Each call owns an independent client. The original `pipe.subscribe` is an alias of `pipe.push`. The caller owns cancellation, credential expiry and any restart policy. A Durable Object can persist subscription parameters and a safe cursor, then reopen with fresh credentials if the source supports replay. An in-process stream cannot migrate between isolates. Arrange for events to reach the same extension as the live stream. WebSocket hibernation does not persist this iterator.

### Webhook without a listener

```ts
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import {
  createEventPipe, createMemoryWebhookSecrets,
  createWebhookHandler, createWebhookSender,
} from '@mcp-events-bridge/pipe'

const url = 'https://pipe.invalid/hooks'
const secrets = createMemoryWebhookSecrets()
const receive = createWebhookHandler(secrets, async delivery => {
  // Handle event, gap and terminated. Persist or forward before acknowledging.
  await acceptOnce(delivery.subscriptionId, delivery.webhookId, delivery)
})
const events = new EventsExtension({
  getPrincipal,
  webhookTtlMs: 600_000,
  webhookSender: createWebhookSender(url, receive),
})
// Register the event types on events.
const pipe = createEventPipe({ events, onError: reportError })
const target = { name: 'todo.created', arguments: {} }
const grant = await pipe.webhook(target, authInfo, { url, secrets })
// Before grant.refreshBefore, call webhook again with the same identity,
// target and URL, supplying the latest processed cursor for replay.
// To remove this subscription:
await pipe.unsubscribeWebhook(target, authInfo, url)
await secrets.delete(grant.id)
```

The sender dispatches the configured URL directly to a Fetch handler. Other URLs fail closed unless you pass a third argument, a secure fallback WebhookSender. Reserve the callback URL for this receiver. Do not let untrusted callers select the URL or access signing secrets. Apply normal event authorization and associate each returned ID with its authorized recipient. The handler authenticates delivery, not access to an application's saved data.

### Separate workers

For a public callback, use the public HTTPS URL and a real server-side webhook sender. Mount `app.post('/hooks', c => receive(c.req.raw))` on the receiving worker. No Pipe instance or live client is required there. The same handler works with a local sender in each emitting worker. Follow the [SDK serverless guide](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.6.0/docs/servers/events.md#run-on-serverless-hosts) for durable server-side webhookStore, replay policy and waitUntil(events.settled(...)).

Implement WebhookSecretStore over shared, protected storage. Keep it scoped to one trusted issuer and callback. The SDK reads pending keys for challenges and bound keys for signed messages. Prepare must be visible before the subscribe request. Bind must atomically replace the pending entry with the current key, retaining the previous key during rotation. Serialize updates for the same principal, URL, event and arguments. Expire abandoned pending entries. If binding fails after the server grants a subscription, reconcile by subscribing again. Keep keys through in-flight deliveries and termination, then delete them. The memory implementation is for a single process.

The SDK unsubscribes by name, arguments and URL. Only the app knows the stored ID to clean up. Handle expiry and termination too. Pipe does not schedule renewals, retry notifications or deduplicate deliveries. The handler returns 204 after success and propagates application errors. The server SDK can retry failed POSTs, so deduplicate by subscriptionId and webhookId. Remove the integration by cancelling streams, unsubscribing webhooks and restoring the original sender.
