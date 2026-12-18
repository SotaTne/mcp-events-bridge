# @mcp-events-bridge/pipe

Private workspace package for the [internal Events connection](../../docs/architecture.md). Import createEventPipe from this package and pass a shared SDK 2.6 EventsExtension and a non-throwing error reporter. Each call needs verified AuthInfo.

- list(params, auth) and poll(params, auth) close their clients on return.
- subscribe(params, auth, signal?, webhook?) returns an iterator for push (default) or webhook. Consume it in a for-await loop or call cancel(). Breaking out closes the client. Abort the signal to interrupt setup.

The caller manages identity expiry and access to stored events. The pipe has no runtime dependency on core or tools.

## Design principle: keep each call independent

The pipe keeps no cache or cursor across calls. The application owns the shared EventsExtension and the SDK manages its leases and replay buffers. Callers pass the cursor back when polling. Only a live subscription needs a long-lived client.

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
- [subscription.ts](src/subscription.ts) keeps its client open while the iterator is active and handles abort, cancellation and cleanup.

## Push or webhook to fetch

Use one core bridge per authorization boundary. Register its fetch tool for the authorized caller and supply that same bridge to the pipe. See the [delivery diagram](../../docs/architecture.md#one-fetch-path-for-push-and-webhook).

```ts
const bridge = createBridge({ toolName: 'events_fetch', store })
const pipe = createEventPipe(events, reportError)
const subscription = await pipe.subscribeForFetch(
  { name: 'todo.created' }, authInfo,
  { bridge, onPublish: ref => notify(ref) },
)
// After notification, the fetch tool calls bridge.fetch(ref.id).
// At shutdown:
await subscription.cancel()
await subscription.done
```

Push is the default. For webhook, create one receiver at startup and mount its POST route before subscribing.

```ts
const webhook = createWebhookReceiver('https://example.org/hooks')
app.post('/hooks/:id', c => webhook.handle(c.req.raw))
// Pass { bridge, onPublish, webhook } as the third argument above.
```

Use a trusted, application-configured public HTTPS base URL. Route callbacks to the owning process. Each live subscription gets a unique path. The SDK verifies signed challenges and deliveries. Configure the server EventsExtension with getPrincipal, webhookSender and webhookTtlMs. A failed subscription rejects without switching delivery modes. Cancellation removes the route.

The non-throwing error reporter receives storage, stream and notification failures. A failed write skips notification. A failed notification leaves the reference fetchable. Processing continues with the next event, without an application retry queue. Separate subscriptions can deliver the same event. This API does not promise exactly-once delivery.
