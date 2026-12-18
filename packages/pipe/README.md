# @mcp-events-bridge/pipe

Private workspace package for the [internal Events connection](../../docs/architecture.md). Import createEventPipe from this package and pass a shared SDK 2.6 EventsExtension and a non-throwing error reporter. Each call needs verified AuthInfo.

- list(params, auth) and poll(params, auth) close their clients on return. A poll rejected for missing parameter headers can retry once with headers derived from the event descriptor.
- subscribe(params, auth, signal?) returns a push iterator. Consume it in a for-await loop or call cancel(). Breaking out closes the client. Abort the signal to interrupt setup.

The caller manages identity expiry and decides what to store or deliver. This package has no core or tools dependency.
