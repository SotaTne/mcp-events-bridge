# @mcp-events-polyfill/core

Store an event and return a reference to it, without sending a notification.

If your events are MCP Events, you do not need this: the [events bridge](../tools/README.md#events-bridge) has it inside. Use it for events of another source, such as webhooks of GitHub:

```ts
import { createEventInbox, formatEventRef } from '@mcp-events-polyfill/core'
import { registerReadTool } from '@mcp-events-polyfill/tools'

const inbox = createEventInbox({ toolName: 'github_events_read_by_id' })
registerReadTool(server, inbox) // the agent reads the event with this tool

const ref = await inbox.put({ name: 'github.push', data: { ref: 'refs/heads/main' } })
await sendToAgent(formatEventRef(ref)) // [mcp-events:github_events_read_by_id] github.push id=evt_123
```

The name of the tool is in the reference, so the agent knows where to read the event, even when the message reaches it outside MCP. Give each inbox a tool name of its own.

## API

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

interface EventInboxOptions {
  toolName: string
  store?: EventStore
  generateId?: (event: Event) => string
}

interface MemoryStoreOptions {
  maxEntries?: number
}

interface EventInbox {
  readonly toolName: string
  put<T = unknown>(event: Event<T>): Promise<EventRef>
  read(id: string): Promise<StoredEvent | null>
}
```

- `createEventInbox({ toolName, store, generateId })` requires `toolName` (`TypeError` when missing or not matching `/^[a-zA-Z0-9_-]{1,64}$/`), defaults `store` to an in-memory store, and accepts an optional `generateId` callback (`TypeError` when provided and not a function).
- `createMemoryStore(options?)` creates a process-local FIFO-evicting store (default `maxEntries: 1000`; pass `Infinity` for unbounded). It keeps `structuredClone` copies, so later changes to an object you put do not reach the store, and `put` rejects data that cannot be cloned.
- `await inbox.put(event)` validates `event.name` (throwing `TypeError`, see [event names](#event-names)), computes the retrieval ID via `generateId(event)` (defaulting to `evt_<uuid>` via `globalThis.crypto.randomUUID()` at call time) and validates it before storing (throwing `TypeError` on whitespace, control characters, empty strings, or >256 chars), keeps only the fields of `Event`, so not a `cursor`, and returns an `EventRef` once the store has it. Write failures reject the call.
- `await inbox.read(id)` returns the stored event or null for a missing ID.
- `formatEventRef(ref)` validates `ref` fields and renders a trusted reference as text, for example `[mcp-events:github_events_read_by_id] github.push id=evt_123`.
- `assertValidEventName(name)` throws the same `TypeError` as `put` does, to check a name early.

### Event names

MCP does not limit the name of an event type. A name goes into the notification, though, so it has to be:

- **1 to 512 bytes in UTF-8**, which is 512 letters of English or 170 of Japanese. A notification too long for where it is sent would lose the event. The text of `formatEventRef` is at most 850 characters, for destinations that have a limit of their own.
- **Valid UTF-8.** Sending anything else would change the name on the way.
- **Without whitespace or invisible characters**, which could make a name look like more of the notification, or hide text in it.

This does not make a name safe to take from others: a sentence in Japanese needs no spaces. Name event types yourself, and never from what users enter.

The store controls retention and durability. See the [security guidance](../../docs/security.md) before sharing a store.
