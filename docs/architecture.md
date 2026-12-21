# Architecture

The app chooses a delivery path per recipient. For example, it can keep sending the existing webhook to one agent and send a reference to another. Removing the latter path requires removing its publish call and tool registration. Other recipients keep their existing subscriptions.

## Package boundaries

The core package owns storage and references. The tools package adds either a fetch-only tool or poll and subscription tools using the official SDK 2.6.x. The legacy webhook-client and webhook-server packages target SDK 2.5.x and are independent of this path.

## How a tool call reaches Events

This is the target architecture for SDK 2.6.x. The public server accepts ordinary tools from older agents. The application creates one EventsExtension and one bridge per process, then registers tools on each public server instance. The internal server exposes only Events. The private pipe package is bundled into tools. Removing the tool registration and closing the bridge leaves native consumers and event definitions intact.

```mermaid
flowchart LR
  Agent -->|tools/call| Tools[tools]
  Tools -->|list, poll, subscribe| Pipe[pipe · private]
  Pipe --> Client[SDK Client]
  Client -->|local fetch| Handler[Private MCP handler]
  Handler --> Events[Shared EventsExtension]
  App -->|emit| Events
  Native[Native agent] <-->|MCP Events| Events
  Tools -->|publish and fetch| Core[core]
  Core --> Store[(EventStore)]
```

Create one Pipe per verified identity with `createEventPipe({ fetch, onError })`. The application binds credentials in the fetch callback. It can call a shared local handler or forward requests to a trusted MCP endpoint. The [Node test](../packages/pipe/tests/hono.test.ts) uses HTTP. In the [Durable Object example](../tests/pipe-workers/README.md), the consumer runs alongside Pipe and receives events directly through the async iterator. The RPC caller does not hold a second stream open.

### Single poll

```mermaid
sequenceDiagram
  participant A as Agent
  participant T as Tools
  participant P as Pipe
  participant E as EventsExtension
  A->>T: events_poll(name, arguments, cursor)
  T->>P: poll(params) on caller-scoped Pipe
  P->>E: events/list via local handler
  E-->>P: Current descriptors
  P->>E: events/poll with mirrored parameter headers
  E-->>P: events, cursor and replay status
  P-->>T: SDK result, temporary client closed
  T-->>A: structuredContent and JSON text
```

Poll works without a notification channel. Pass the cursor back on the next call. A missing or null cursor starts from now. The SDK owns leases and replay limits. Check truncated and hasMore. Poll cannot discover stored references or guarantee recovery after downtime.

### Continuing subscription

```mermaid
sequenceDiagram
  participant A as Agent
  participant T as Tools
  participant P as Pipe
  participant E as EventsExtension
  participant S as Store
  participant N as App notifier
  A->>T: events_subscribe
  T->>P: push(params) on caller-scoped Pipe
  P->>E: events/stream
  E-->>P: active
  T-->>A: subscription ID
  Note over A,T: Agent can disconnect
  E-->>P: matched and transformed event
  P-->>T: async iterator
  T->>S: save in principal scope
  S-->>T: saved
  T->>N: onPublish(ref, principal)
  N-->>A: reference only
  A->>T: events_fetch(id) with fresh authentication
  T->>S: read in caller scope
  S-->>T: payload or missing
  T-->>A: tool result
  A->>T: events_unsubscribe(name, arguments)
  T->>P: cancel and close
```

## Lifetime and failures

An older client calls a normal MCP tool. Each distinct subscription gets a dedicated SDK client with EventsClientExtension. StreamableHTTPClientTransport routes fetch directly to a private createMcpHandler in the same process. Only the EventsExtension instance is shared with the public server. No listener, outbound request or webhook receiver is needed. The SDK handles push, filtering, transformation and stream recovery. The bridge consumes the async iterator, stores each payload under a principal-prefixed key and passes a reference to the application.

The process retains the original authInfo for the subscription lifetime. The application must stop delivery on credential expiry. Earlier revocation requires application enforcement. Cancel subscriptions when access changes. No automatic restoration, cross-replica coordination or durable inbox is provided. Use a single long-lived owner for each subscription. Budget one stream and one client per active subscription. An agent disconnect need not terminate a subscription while its owner remains active. A Durable Object can be evicted and requires explicit recovery. Shutdown cancels streams but does not drain application callbacks already in flight.

Report errors through a non-throwing onError callback. A storage failure ends consumption. A failed notification leaves the event stored and consumption continues. The app owns retries. A gap report means events may have been skipped.

## One event, two requests

1. The app verifies an incoming event and selects a trusted name. For internal events the app can call the bridge directly.
2. The bridge assigns a retrieval ID, awaits the store write and returns an EventRef. A failed write produces no reference.
3. The app decides how to notify the recipient. A failed notification does not roll back the write. The app owns retries.
4. A later MCP tool call resolves the ID in the caller's authorized scope. If the MCP server is created per request, register the tool on each instance and share the underlying store across requests.

A reference carries the retrieval tool because an out-of-band message loses MCP connection context. Formatting is separate so structured channels need no text field. The tool name locates a reader and cannot authenticate the sender.

## Limits

Two store operations support lookup by known ID. They do not provide unread discovery, atomic deduplication or guaranteed delivery. An agent without a notification channel needs an external inbox. The core bridge does not select clients or manage subscriptions.
