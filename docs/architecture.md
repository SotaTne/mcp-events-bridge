# Architecture

An agent that supports MCP Events connects to your server directly, and this project has no part in it. For the others, you add the **events bridge** to the same server. It uses your events as an ordinary client would, and offers them to the agent as tools.

The words used here are defined in [terms](terms.md) (in Japanese).

## The parts

```mermaid
flowchart LR
  Native["Agent with MCP Events"] <-->|MCP Events| Events
  Agent["Agent with tools only"] -->|tools/call| Tools
  subgraph Server["Your MCP server"]
    Tools["Tools of the bridge"] --> Bridge["Events bridge"]
    Bridge -->|as an ordinary client, through your fetch| Events["Your events, in the EventsExtension of the SDK"]
    Bridge -->|messages with an ID| Connector["Your connector"]
  end
  Connector -->|a channel the agent reads| Agent
```

Only `push` and `webhook` need a connector. With `poll`, the agent asks.

| Package | What it does |
| --- | --- |
| [tools](../packages/tools/README.md) | The bridge and its tools. Also a tool to read events kept without the bridge |
| [core](../packages/core/README.md) | Keeps events, and makes and formats references. The bridge uses it, and it works on its own for events of any source |
| [pipe](../packages/pipe/README.md) | The MCP Events client of the bridge. Built into tools, and not published |
| [muse-connector](../packages/muse-connector/README.md) | A connector that sends messages to a Muse |
| [noise-xx-aesgcm](../packages/noise-xx-aesgcm/README.md) | The encrypted channel of muse-connector |

Tools builds on Core and Pipe. Neither of those knows the other, or Tools.

| Who | Decides |
| --- | --- |
| Your server | Who the caller is, who may see an event, how many subscriptions they may have, and what can be sent again |
| The bridge | What to tell whom, and when |
| Your connector | How a message gets to the agent |
| Your stores | How long events, subscriptions and positions are kept |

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

## How each mode works

Every operation of the bridge opens a client of its own, as the caller. It sends requests through the `fetch` you give, which usually calls the same server in the same process. It can also go to a server over HTTP. Then send it to one fixed, trusted address, and add the credentials there.

### Poll

```mermaid
sequenceDiagram
  participant A as Agent
  participant B as Bridge
  participant E as Your events
  A->>B: events_poll(name, cursor)
  B->>E: events/list
  E-->>B: The event type, for the headers of the request
  B->>E: events/poll
  E-->>B: Events and the next cursor
  B-->>A: The same
```

The bridge remembers nothing. The agent passes the cursor back the next time, and without one it starts from now.

### Push

```mermaid
sequenceDiagram
  participant A as Agent
  participant B as Bridge
  participant E as Your events
  A->>B: events_subscribe(name)
  B->>E: events/stream, which stays open
  B-->>A: The subscriptions they have now
  E-->>B: An event
  B->>B: Keep it in the store
  B->>A: A message with the ID, by your connector
  A->>B: events_read_by_id(id)
  B-->>A: The event
```

The stream lives in the process that opened it. So the process has to keep running, and each user has to come back to the same one.

### Webhook

```mermaid
sequenceDiagram
  participant A as Agent
  participant B as Bridge
  participant E as Your events
  A->>B: events_subscribe(name)
  B->>E: events/subscribe, with a URL of the bridge
  E->>B: Challenge, in the same process
  B-->>E: Answer
  Note over E: Keeps the subscription in the webhookStore
  B-->>A: The subscriptions they have now
  Note over B,E: Any process, any time later
  E->>B: Signed event, in the same process
  B->>B: Verify it, and keep it in the store
  B->>A: A message with the ID, by your connector
  A->>B: events_read_by_id(id)
  B-->>A: The event
```

The URL is never on the network. `createWebhookSender` recognizes it, and hands the webhook to the bridge. The URL says whose subscription it is, and [the signing secret is computed from it](../packages/pipe/README.md#webhook-signing-secrets). So the bridge has nothing of its own to remember.

### Which to choose

- **Serverless**: `poll` or `webhook`, but [not both for one event](../packages/tools/README.md#poll-and-webhook-on-serverless-hosts), which the SDK cannot do well yet.
- **A server that keeps running**: any. Of the two that tell the agent, `push` needs less setup.
- **Cloudflare Workers with `push`**: it works in a Durable Object, as [this test](../tests/polyfill-only-e2e/app/worker.ts) does. But the Durable Object can never rest, [which costs too much](../examples/shopping-list-only-push/README.md#why-not-on-cloudflare-workers) for most uses.

## Events without MCP Events

If your events come from elsewhere, such as webhooks of GitHub, you do not need the bridge. Keep them with Core, send the reference yourself, and register one tool to read them:

```mermaid
sequenceDiagram
  participant App as Your app
  participant I as Event inbox (Core)
  participant A as Agent
  participant T as Read tool (Tools)
  App->>I: put(event)
  I-->>App: Reference with an ID and the name of the tool
  App->>A: The reference, through a channel the agent reads
  A->>T: tools/call with the ID
  T->>I: read(id)
  I-->>T: The event, or null
  T-->>A: The event, or an error
```

This inbox does not know users, unlike the bridge. So [control who may read](security.md) yourself: neither the name of the tool nor an ID proves who is asking.

## Limits on subscriptions

The events bridge in Tools limits neither how many subscriptions a user has nor how fast they are made. The right number differs from service to service, and clients that support MCP Events do not go through the bridge. So that is for whoever runs the server to decide, with `maxSubscriptions` and `onSubscribe`.

The SDK also limits how fast webhook URLs are verified: 10 a minute for each host, and 3 at once for each principal. That keeps an MCP server from being used to flood somebody else's. A webhook of the bridge never leaves the process, so the bridge stays clear of both limits:

- **Each subscription has a host of its own**, computed from whose it is, to what, and the master secret. So nobody can guess it, and use up the 10 to keep a user from subscribing. The query says the same in a form that can be read back, which is how the bridge knows a webhook's subscription without storing anything. The host cannot say it all by itself: long arguments would make it longer than a host name may be.
- **The bridge subscribes and unsubscribes one at a time for each user.** Nothing is refused, only put in order. It also makes an unsubscribe wait for a subscribe asked for just before it.

Waiting and trying again, as the SDK's client does, would hold up a tool call for up to a minute.

## When something fails

| What failed | What happens |
| --- | --- |
| A tool call | The agent sees the error |
| Storing an event | It goes to `onError`, and [the event comes again](../packages/tools/README.md#when-the-store-is-down) |
| Sending a message | It goes to `onNotifyFail`. The event stays stored, and the bridge does not send the message again by itself |
| The process stopped, with `push` | The subscriptions are gone. The agent finds out from `events_status`, and subscribes again |
| The process stopped, with `webhook` | The subscriptions go on, if your stores outlast the process |

With a [`cursorStore`](../packages/tools/README.md#remember-how-far-each-subscription-got), a subscription goes on from where it was, if your events can be sent again.

## Limits

- An agent without a channel that your app can write to cannot be told. It can still poll.
- Nothing lists the events an agent has not read. It needs the ID from the message.
- A message can come twice in [rare cases](../packages/tools/README.md#when-an-event-comes-twice), and an event that the server can no longer send again is lost.
