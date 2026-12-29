# @mcp-events-polyfill/core

Store an event and return a reference without sending a notification.

```ts
interface Event<T = unknown> {
  name: string
  data: T
  eventId?: string
  timestamp?: string
  _meta?: Record<string, unknown> // what the server says about the event beside its data
}

interface StoredEvent<T = unknown> extends Event<T> {
  refId: string // the ID in its EventRef, not the server's eventId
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

interface EventKeeperOptions {
  toolName: string
  store?: EventStore
  generateId?: (event: Event) => string
}

interface MemoryStoreOptions {
  maxEntries?: number
}

interface EventKeeper {
  readonly toolName: string
  keep(event: Event): Promise<EventRef>
  read(id: string): Promise<StoredEvent | null>
}
```

- `createEventKeeper({ toolName, store, generateId })` requires `toolName` (`TypeError` when missing or not matching `/^[a-zA-Z0-9_-]{1,64}$/`), defaults `store` to an in-memory store, and accepts an optional `generateId` callback (`TypeError` when provided and not a function).
- `createMemoryStore(options?)` creates a process-local FIFO-evicting store (default `maxEntries: 1000`; pass `Infinity` for unbounded). It keeps `structuredClone` copies, so later changes to a kept object do not reach the store, and data that cannot be cloned rejects `keep`.
- `await keeper.keep(event)` validates `event.name` (throwing `TypeError`, see [event names](#event-names)), computes the retrieval ID via `generateId(event)` (defaulting to `evt_<uuid>` via `globalThis.crypto.randomUUID()` at call time) and validates it before `put` (throwing `TypeError` on whitespace, control characters, empty strings, or >256 chars), keeps only the fields of `Event`, so not a `cursor`, and returns an `EventRef` after `put` succeeds. Write failures reject the call.
- `await keeper.read(id)` returns the stored event or null for a missing ID.
- `formatEventRef(ref)` validates `ref` fields and renders a trusted reference as text, for example `[mcp-events:github_events_read_by_id] github.push id=evt_123`.

### Event names

MCP does not limit the name of an event type. A name goes into the notification, though, so it has to be:

- **1 to 512 bytes in UTF-8**, which is 512 letters of English or 170 of Japanese. A notification too long for where it is sent would lose the event. The text of `formatEventRef` is at most 850 characters, for destinations that have a limit of their own.
- **Valid UTF-8.** Sending anything else would change the name on the way.
- **Without whitespace or invisible characters**, which could make a name look like more of the notification, or hide text in it.

This does not make a name safe to take from others: a sentence in Japanese needs no spaces. Name event types yourself, and never from what users enter.

The store controls retention and durability. See the [security guidance](../../docs/security.md) before sharing a store.
