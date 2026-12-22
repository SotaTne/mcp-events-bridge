# Architecture

Choose a path per recipient. An agent with native MCP Events support can connect directly. An application that wants to consume Events can use **Pipe alone**. For an agent that can only call tools, the application can save a payload with **Bridge** and send a short reference through an existing notification channel.

## Package boundaries

```mermaid
flowchart TB
  Server["MCP Events server"] -->|native delivery| Native["Events-capable agent"]
  Server -->|poll result, push or webhook| Pipe["Pipe · standalone client"]
  Pipe -->|result, iterator or verified delivery| App["Application"]
  Other["Other event source"] --> App
  App -->|consume directly| Consumer["Application logic"]
  App -->|optional publish| Core["Core Bridge"]
  Core -->|put and get| Store[(EventStore)]
  App -->|notify with EventRef| Agent["Tool-only agent"]
  Agent -->|tools/call with ID| Tools["Fetch tool"]
  Tools -->|fetch by ID| Core
```

Arrows show data flow and calls. The application connects the packages. [Pipe](../packages/pipe/README.md) imports neither Core nor Tools. Tools builds on both. [Core](../packages/core/src/bridge.ts) can publish an event from any source. [Tools](../packages/tools/src/register-tools.ts) registers a reader against a Bridge.

| Owner | Responsibility |
| --- | --- |
| Application | Verify credentials, bind the transport, authorize reads, choose recipients and notify them |
| Pipe | Create SDK clients and execute Events operations |
| Tools | Offer Events operations as MCP tools, manage each user's subscriptions, receive webhooks and verify them |
| MCP server | Resolve the principal, enforce event access and manage delivery and replay |
| Core, with its fetch tool | Save payloads, issue references and expose lookup by ID |
| Runtime | Run the consumer and provide storage and recovery mechanisms chosen by the application |

## How a tool call reaches Events

**Available today.** `registerTools(server, bridge)` exposes the configured retrieval tool. Calling it reads an already stored payload. This path never opens a Pipe connection. The application can acquire the payload earlier through Pipe or any other source.

```mermaid
sequenceDiagram
  participant App as Application
  participant B as Core Bridge
  participant S as EventStore
  participant A as Agent
  participant T as Fetch tool
  App->>B: publish(event)
  B->>S: put(id, storedEvent)
  S-->>B: Stored
  B-->>App: EventRef with tool name and ID
  App-->>A: Notify through chosen channel
  A->>T: tools/call with ID
  T->>B: fetch(id)
  B->>S: get(id)
  S-->>B: Stored event or null
  B-->>T: Lookup result
  T-->>A: Payload or tool error
```

Register the tool on each server instance. Share the appropriate store across publishing and retrieval. The host must enforce [access control](security.md) for the caller. Neither a tool name nor an ID proves identity. A failed write yields no reference. Notification failure leaves the stored event in place. The app owns retries.

**Events tools.** `registerEventsTools(server, bridge)` lets an agent list, poll and subscribe to events itself. The [Events bridge](../packages/tools/README.md#events-bridge) opens a Pipe for the caller of each tool call, and keeps what subscriptions deliver in Core. An application can call Pipe directly at the same boundary.

```mermaid
flowchart TB
  Agent["Agent"] -->|tools/call| Tools["Events tools"]
  Tools -->|arguments and verified identity| Bridge["Events bridge"]
  Bridge -->|list, poll, push or webhook| Pipe["Caller-scoped Pipe"]
  Pipe -->|SDK Request| F["Application fetch callback"]
  F -->|in process| Local["Shared MCP handler"]
  F -->|over HTTP| Remote["Trusted MCP endpoint"]
  Bridge -->|delivered events, per user| Core["Core Bridge"]
```

A subscription ends with the same steps whichever way the event arrives.

```mermaid
sequenceDiagram
  participant A as Agent
  participant B as Events bridge
  participant E as MCP server
  A->>B: events_subscribe
  B->>E: events/stream or events/subscribe
  E-->>B: Active
  B-->>A: delivery and refreshBefore
  E->>B: Event on the push stream, or as a signed webhook
  B->>B: Store it for this user
  B-->>A: Notify with an ID, through the application's onPublish
  A->>B: events_fetch with the ID
  B-->>A: Stored event
```

The two fetch destinations are alternatives. Create a Pipe per verified context. Creating it opens no connection. A local callback can capture `authInfo` and call `handler.fetch(request, { authInfo })`. For HTTP, route the synthetic request URL to a fixed trusted endpoint and supply credentials there. See the [local](../tests/pipe/local/app/client.ts) and [Hono on Node](../tests/pipe/hono/tests/http.test.ts) examples.

### Single poll

```mermaid
sequenceDiagram
  participant A as Caller
  participant P as Pipe
  participant E as MCP server via injected fetch
  A->>P: poll(params)
  P->>E: events/list on a fresh SDK client
  E-->>P: Current descriptors
  P->>P: Build parameter headers
  P->>E: events/poll
  E-->>P: Events, cursor and replay status
  P->>P: Close client
  P-->>A: Poll result
```

Pass the cursor back on the next call. A missing or null cursor starts from now. Check `truncated` and `hasMore`. Pipe caches neither descriptors nor cursors. If listing fails, it closes the client without polling. No store or notification channel is required.

### Continuing subscription

```mermaid
sequenceDiagram
  participant A as Application
  participant P as Pipe
  participant E as MCP server via injected fetch
  A->>P: push(params)
  P->>E: SDK push subscription
  E-->>P: Active stream
  P-->>A: Async iterator and cancel handle
  loop While subscribed
    E-->>P: Matched event
    P-->>A: Next iterator value
    A->>A: Consume or publish through Bridge
  end
  A->>P: Cancel subscription
  P->>P: Close dedicated client
```

The iterator is available before the first event. Each push call opens its own client. The application consumes the iterator, handles gaps and cancels on shutdown, expiry or revocation. A caller can also break out of iteration. For signed POST delivery, see the [webhook sequence](../packages/pipe/README.md#webhook-without-a-listener).

## Lifetime and failures

In the [Durable Object example](../tests/pipe/workers/README.md), the consumer and Pipe run in one object. A short RPC starts consumption. No second HTTP stream to the RPC caller is needed. The live client cannot survive eviction. Restore authorized subscriptions explicitly and use a saved cursor where replay is available.

Pipe reports SDK client errors through the supplied non-throwing `onError`. Handle operation failures in the caller. Pipe provides no background retry scheduler. A webhook receiver returns 204 after the application processes the delivery. Handle duplicate deliveries if the sender retries.

## Limits

The store supports lookup by known ID. It provides no unread discovery, atomic deduplication or guaranteed delivery. Agents without a notification channel need another discovery mechanism. Core does not manage subscriptions.
