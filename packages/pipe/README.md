# @mcp-events-bridge/pipe

Private workspace package for the [internal Events connection](../../docs/architecture.md). Import createEventPipe from this package and pass a shared SDK 2.6 EventsExtension and a non-throwing error reporter. Each call needs verified AuthInfo.

- list(params, auth) and poll(params, auth) close their clients on return. A poll rejected for missing parameter headers can retry once with headers derived from the event descriptor.
- subscribe(params, auth, signal?) returns a push iterator. Consume it in a for-await loop or call cancel(). Breaking out closes the client. Abort the signal to interrupt setup.

The caller manages identity expiry and decides what to store or deliver. This package has no core or tools dependency.

## Check a connection

Run this explicitly at startup or in a diagnostic. Each check opens a temporary SDK client, negotiates the protocol, calls Events list with the supplied identity and closes the client. It never starts a subscription or consumes an event. An empty registry is a successful check. Connection and listing errors reject the promise.

```ts
const pipe = createEventPipe(events, reportError)
const { protocolEra, eventCount } = await pipe.check(authInfo)
```

The check confirms discovery and listing only. Exercise a real subscription to verify delivery. A normal poll needs no prior check. After a list or check, the pipe reuses the registry's validated header paths and names. It builds header values from each request's arguments. On a header mismatch it refreshes the declarations and retries once only if the outgoing headers change.

## Source map

[pipe.ts](src/pipe.ts) assembles the public methods re-exported by [index.ts](src/index.ts). [connection.ts](src/connection.ts) owns the local handler and creates an authenticated SDK client for each operation.

- Single calls use `once`, which closes the client in a finally block. [poll.ts](src/poll.ts) shares the descriptor cache between listing, diagnostics and polling. [param-headers.ts](src/param-headers.ts) encodes values for each request.
- [subscription.ts](src/subscription.ts) keeps its client open while the iterator is active and handles abort, cancellation and cleanup.
