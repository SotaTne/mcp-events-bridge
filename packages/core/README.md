# @mcp-events-bridge/core

Proposed v0.0.1 API. Store an event and return a reference without sending a notification.

```ts
interface Event<T = unknown> {
  name: string
  data: T
  eventId?: string
  timestamp?: string
}

interface StoredEvent<T = unknown> extends Event<T> {
  id: string
  receivedAt: string
}

interface EventRef {
  id: string
  name: string
  tool: string
}

interface EventStore {
  put(id: string, event: StoredEvent): Promise<void>
  get(id: string): Promise<StoredEvent | null>
}

interface BridgeOptions {
  store?: EventStore
  toolName?: string
}

interface Bridge {
  readonly toolName: string
  publish(event: Event): Promise<EventRef>
  fetch(id: string): Promise<StoredEvent | null>
}
```

- `createBridge({ store, toolName })` accepts optional settings. Defaults are an in-memory store and `events_fetch`.
- `createMemoryStore()` creates a process-local store.
- `await bridge.publish(event)` assigns an ID independent of the upstream eventId and returns an EventRef after put succeeds. Write failures reject the call.
- `await bridge.fetch(id)` returns the stored event or null for a missing ID.
- `formatEventRef(ref)` renders a trusted reference as text, for example `[mcp-events:events_fetch] github.push id=evt_123`.

The store controls retention and durability. See the [security guidance](https://github.com/SotaTne/mcp-events-bridge/blob/main/docs/security.md) before sharing a store.
