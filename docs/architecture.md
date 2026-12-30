# Architecture

Choose a path per recipient. An agent with native MCP Events support can connect directly. An application that wants to consume Events can use **Pipe alone**. For an agent that can only call tools, the application can save a payload with **Core** and send a short reference through an existing notification channel.

The words used here are defined in [terms](terms.md) (in Japanese).

## Package boundaries

```mermaid
flowchart TB
  Server["MCP Events server"] -->|native delivery| Native["Events-capable agent"]
  Server -->|poll result or push| Pipe["Pipe · standalone client"]
  Pipe -->|result or iterator| App["Application"]
  Server -->|webhook| Receiver["Tools webhook receiver"]
  Receiver -->|verified event| App
  Other["Other event source"] --> App
  App -->|consume directly| Consumer["Application logic"]
  App -->|optional keep| Core["Core event keeper"]
  Core -->|put and get| Store[(EventStore)]
  App -->|notify with EventRef| Agent["Tool-only agent"]
  Agent -->|tools/call with ID| Tools["Read tool"]
  Tools -->|read by ID| Core
```

Arrows show data flow and calls. The application connects the packages. [Pipe](../packages/pipe/README.md) imports neither Core nor Tools. Tools builds on both. [Core](../packages/core/src/event-keeper.ts) can keep an event from any source. [Tools](../packages/tools/src/register-read-tool.ts) registers a reader against an event keeper.

| Owner | Responsibility |
| --- | --- |
| Application | Verify credentials, bind the transport, authorize reads, choose recipients and notify them, with a connector when it uses the bridge |
| Pipe | Create SDK clients and execute Events operations |
| Tools | Offer Events operations as MCP tools, subscribe for users whose agent cannot, receive webhooks and verify them |
| MCP server | Resolve the principal, enforce event access and manage delivery and replay |
| Core, with its read tool | Save payloads, issue references and expose lookup by ID |
| Runtime | Run the consumer and provide storage and recovery mechanisms chosen by the application |

## What the bridge does and does not do

The bridge stands in for a client that supports MCP Events. **It takes on what such a client can do and an agent with only ordinary tools cannot.**

### It does

- Speak to the server as an ordinary Events client. That part is Pipe.
- Offer, as tools, the operations of such a client and the state of the subscriptions it would hold.
- Keep each event, pass on a reference and let a tool read it, because the agent cannot receive events directly.

### It does not

- Add what a client that supports MCP Events cannot do either.
- Do ahead of time what the agent can do by calling a tool.
- Decide again what the server decides, such as who may see an event or how many subscriptions a user may have.

### No limits of its own

The server's limits apply as they are. The bridge refuses something the standard allows only for one of these reasons, and says which:

- **It cannot be avoided** by the way the bridge works.
- **It is a security problem.** Allowing it could lead to prompt injection or something like it.

### Thin enough to run anywhere

- Webhook and poll do not count on the process staying. What has to last goes into the stores the application passes.
- Push needs a process that keeps running, to hold its connection.
- Nothing depends on what only one runtime offers.

## How a tool call reaches Events

**Available today.** `registerReadTool(server, keeper)` exposes the configured read tool. Calling it reads an already stored payload. This path never opens a Pipe connection. The application can acquire the payload earlier through Pipe or any other source.

```mermaid
sequenceDiagram
  participant App as Application
  participant B as Core event keeper
  participant S as EventStore
  participant A as Agent
  participant T as Read tool
  App->>B: keep(event)
  B->>S: put(id, storedEvent)
  S-->>B: Stored
  B-->>App: EventRef with tool name and ID
  App-->>A: Notify through chosen channel
  A->>T: tools/call with ID
  T->>B: read(id)
  B->>S: get(id)
  S-->>B: Stored event or null
  B-->>T: Lookup result
  T-->>A: Payload or tool error
```

Register the tool on each server instance. Share the appropriate store across keeping and retrieval. The host must enforce [access control](security.md) for the caller. Neither a tool name nor an ID proves identity. A failed write yields no reference. Notification failure leaves the stored event in place. The app owns retries.

**Events tools.** `registerEventsTools(server, bridge)` lets an agent list, poll and subscribe to events itself. The [Events bridge](../packages/tools/README.md#events-bridge) opens a Pipe for the caller of each tool call. The bridge can also subscribe for a user, by push or webhook, store each event and have the application's [connector](../packages/tools/README.md#connectors) pass a reference on. The bridge decides what to tell whom, and the connector how it gets there. An application can call Pipe directly at the same boundary.

```mermaid
flowchart TB
  Agent["Agent"] -->|tools/call| Tools["events_list, events_poll and events_subscribe"]
  Tools -->|arguments and verified identity| Bridge["Events bridge"]
  Bridge -->|list, poll or subscribe| Pipe["Caller-scoped Pipe"]
  Pipe -->|SDK Request| F["Application fetch callback"]
  F -->|in process| Local["Shared MCP handler"]
  F -->|over HTTP| Remote["Trusted MCP endpoint"]
```

The two fetch destinations are alternatives. Create a Pipe per verified context. Creating it opens no connection. A local callback can capture `authInfo` and call `mcpHandler.fetch(request, { authInfo })`. For HTTP, route the synthetic request URL to a fixed trusted endpoint and supply credentials there. See the [local](../tests/polyfill-only-e2e/app/server.ts) example.

### Single poll

```mermaid
sequenceDiagram
  participant A as Caller
  participant P as Pipe
  participant E as MCP server via injected fetch
  A->>P: poll(params)
  P->>E: events/list on a fresh SDK client
  E-->>P: Current event types
  P->>P: Build parameter headers
  P->>E: events/poll
  E-->>P: Events, cursor and replay status
  P->>P: Close client
  P-->>A: Poll result
```

Pass the cursor back on the next call. A missing or null cursor starts from now. Check `truncated` and `hasMore`. Pipe caches neither event types nor cursors. If listing fails, it closes the client without polling. No store or notification channel is required.

### Continuing subscription

```mermaid
sequenceDiagram
  participant A as Application
  participant P as Pipe
  participant E as MCP server via injected fetch
  A->>P: subscribePush(params)
  P->>E: SDK push subscription
  E-->>P: Active stream
  P-->>A: Async iterator and cancel handle
  loop While subscribed
    E-->>P: Matched event
    P-->>A: Next iterator value
    A->>A: Consume or keep through Core
  end
  A->>P: Cancel subscription
  P->>P: Close dedicated client
```

The iterator is available before the first event. Each call opens its own client. The application consumes the iterator, handles gaps and cancels on shutdown, expiry or revocation. A caller can also break out of iteration. For signed POST delivery, see the [webhook sequence](../packages/pipe/README.md#webhook-without-a-listener).

## Limits on subscriptions

The events bridge in Tools limits neither how many subscriptions a user has nor how fast they are made. The right number differs from service to service, and clients that support MCP Events do not go through the bridge. So that is for whoever runs the server to decide, with `maxSubscriptions` and `onSubscribe`.

The SDK also limits how fast webhook URLs are verified: 10 a minute for each host, and 3 at once for each principal. That keeps an MCP server from being used to flood somebody else's. A webhook of the bridge never leaves the process, so the bridge stays clear of both limits:

- **Each subscription has a host of its own**, a hash of whose it is and to what. The query says the same in a form that can be read back, which is how the bridge knows a webhook's subscription without storing anything. The host cannot say it all by itself: long arguments would make it longer than a host name may be.
- **The bridge subscribes and unsubscribes one at a time for each user.** Nothing is refused, only put in order. It also makes an unsubscribe wait for a subscribe asked for just before it.

Waiting and trying again, as the SDK's client does, would hold up a tool call for up to a minute.

## Lifetime and failures

On Cloudflare Workers, push runs in a Durable Object, as in [this Worker](../tests/polyfill-only-e2e/app/worker.ts). A short request starts the subscription, and no second HTTP stream to its caller is needed. The live client cannot survive eviction. Subscribe again for the caller, and pass a `cursorStore` to go on from where the subscription was, where replay is available.

Pipe reports SDK client errors through the supplied non-throwing `onError`. Handle operation failures in the caller. Pipe provides no background retry scheduler. A webhook receiver returns 204 after the application processes the delivery. Handle duplicate deliveries if the sender retries.

## Limits

The store supports lookup by known ID. It provides no unread discovery, atomic deduplication or guaranteed delivery. Agents without a notification channel need another discovery mechanism. Core does not manage subscriptions.
