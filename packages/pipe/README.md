# @mcp-events-bridge/pipe

Private workspace package for the [internal Events connection](../../docs/architecture.md). Import createEventPipe from this package and pass a shared SDK 2.6 EventsExtension and a non-throwing error reporter. Each call needs verified AuthInfo.

- list(params, auth) and poll(params, auth) close their clients on return.
- subscribe(params, auth, signal?) returns a push iterator. Consume it in a for-await loop or call cancel(). Breaking out closes the client. Abort the signal to interrupt setup.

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
- [subscription.ts](src/subscription.ts) keeps its client open while the iterator is active and handles abort, cancellation and cleanup.
