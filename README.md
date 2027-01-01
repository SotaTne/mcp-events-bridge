# mcp-events-polyfill

English | [日本語](./README-ja.md)

Let agents without [MCP Events (SEP-3415)](https://modelcontextprotocol.io/seps/3415-events-extension) support use events through ordinary MCP tools.

You write your events with the official MCP SDK, as always. Then you add the polyfill to the same server with two calls. The agent needs no change, only the ability to call MCP tools.

**No other server, and no new port.** The polyfill runs in the same process as your server, and gets your events without touching the network, whether by `poll`, `push` or `webhook`. With `webhook` and `push`, it then tells the agent in the way you choose.

Once your agents support MCP Events, take the polyfill out. Your events stay as they are.

## Which to choose

**Can your app send a message to the agent, such as in its chat or through an API? Use `webhook`.** It runs anywhere, and subscriptions go on when your process stops. If it cannot, use `poll`.

| | `webhook` | `poll` | `push` |
| --- | --- | --- | --- |
| The agent | Is told | Asks | Is told |
| You write | How to send a message, and two stores | Nothing more | How to send a message |
| Your server | Any, serverless too | Any. On serverless hosts, write the event with `check` | Has to keep running |
| Example | [Shopping list by webhook](examples/shopping-list-only-webhook/README.md) | [Shopping list by poll](examples/shopping-list-only-poll/README.md) | [Shopping list by push](examples/shopping-list-only-push/README.md) |

`poll` can be combined with one of the others. On serverless hosts, the SDK cannot serve [both poll and webhook](packages/tools/README.md#poll-and-webhook-on-serverless-hosts) well from one event yet.

The examples are the same app in three ways: when someone in your household adds something to the shopping list, your agent hears of it.

## Quick start

### webhook

The agent subscribes once, and is told of each event:

```mermaid
sequenceDiagram
  participant A as Agent
  participant S as Your server, with the polyfill
  A->>S: events_subscribe(todo.created)
  Note over S: A to-do is created
  S->>A: [mcp-events:events_read_by_id] todo.created id=evt_123
  A->>S: events_read_by_id(evt_123)
  S-->>A: The event
```

The message carries only an ID, and the agent reads the event with a tool. MCP itself has no way to wake up an agent without MCP Events, so you say how to send the message, with a [connector](packages/tools/README.md#connectors). To try it, you need no database:

```ts
import { createEventsBridge, registerEventsTools } from '@mcp-events-polyfill/tools'
import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import {
  EventsExtension,
  InMemoryWebhookSubscriptionStore,
} from '@modelcontextprotocol/server/ext/events'
import { z } from 'zod'

// Who is calling, as your authentication says. The events and the polyfill have to agree on it.
const principalOf = (authInfo?: AuthInfo) => (authInfo?.extra?.userId as string) ?? null

const webhookStore = new InMemoryWebhookSubscriptionStore() // To try it. See "In production".

// The polyfill. It subscribes to your own server, on behalf of the agent.
const bridge = createEventsBridge({
  modes: ['webhook'],
  fetch: (request, authInfo) => mcp.fetch(request, { authInfo }),
  principalOf,
  destinationOf: () => undefined, // All agents of a user share their subscriptions
  // How to send a message to the agent of this user. `sendToAgentOf` is yours to write.
  createConnector: ({ principal }) => ({
    sendMessage: ({ text }) => sendToAgentOf(principal, text),
  }),
  webhookStore,
  webhookMasterSecret: process.env.WEBHOOK_MASTER_SECRET!, // openssl rand -base64 32
})

// Your events, as the MCP SDK asks for.
const events = new EventsExtension({
  getPrincipal: (ctx) => principalOf(ctx.http?.authInfo),
  webhookStore,
  webhookSender: bridge.createWebhookSender(),
  webhookTtlMs: 30 * 24 * 60 * 60 * 1000, // How long a subscription lasts
})
const todoCreated = events.registerEvent('todo.created', {
  description: 'A to-do was created.',
  payloadSchema: z.object({ title: z.string() }),
  emitOnly: true,
  match: ({ principal }, { data }) => canSee(principal, data), // Who may see it. Yours to write
})

const mcp = createMcpHandler(() => {
  const server = new McpServer({ name: 'todo', version: '1.0.0' }, { extensions: [events] })
  registerEventsTools(server, bridge) // The polyfill
  return server
})

// When it happens:
await todoCreated.emit({ data: { title: 'Buy milk' } })
```

Agents that support MCP Events use them directly. To send webhooks to those too, [pass their sender](packages/tools/README.md#subscribe-by-webhook). The webhooks of the polyfill never leave the process, so there is no URL to open to the outside.

#### In production

- **Keep both stores in your database**, or a restart loses the subscriptions and the events not read yet. Replace `webhookStore`, which the SDK needs for any webhook, and pass a [`store`](packages/tools/README.md#the-store) to the bridge for the events. [The example](examples/shopping-list-only-webhook/src/storage.ts) has both for Cloudflare Workers.
- **Send again what could not be sent.** The event stays stored, but the polyfill does not send the message again by itself. Put it in a queue of yours:

  ```ts
  const bridge = createEventsBridge({
    // the options above, and:
    onNotifyFail: (error, message) => queue.add(message),
  })

  // Later, in a job of your queue:
  await sendToAgentOf(message.principal, message.text)
  ```

- **Subscriptions end at `refreshBefore`**, and nobody is told. The agent has to subscribe again before. `events_subscribe` and `events_status` show it the time.
- **On serverless hosts**, add `replay: false` to the event, and wait for `events.settled()` after `emit`, or the process may stop before the message is sent.

### poll

The agent asks what happened, so there is nothing to send. In the code above, replace `events` and `bridge`, and leave out `webhookStore`:

```ts
const events = new EventsExtension({ getPrincipal: (ctx) => principalOf(ctx.http?.authInfo) })

const bridge = createEventsBridge({
  modes: ['poll'],
  fetch: (request, authInfo) => mcp.fetch(request, { authInfo }),
})
```

The agent gets two tools: `events_list` shows what there is, and `events_poll` tells what happened since it last asked.

### push

The agent is told, as with `webhook`, but there is no store to write. The server has to keep running, and subscriptions end when it stops. In the code for `webhook`, replace `events` and `bridge`, and leave out `webhookStore`:

```ts
const events = new EventsExtension({ getPrincipal: (ctx) => principalOf(ctx.http?.authInfo) })

const bridge = createEventsBridge({
  modes: ['push'],
  fetch: (request, authInfo) => mcp.fetch(request, { authInfo }),
  principalOf,
  destinationOf: () => undefined,
  createConnector: ({ principal }) => ({
    sendMessage: ({ text }) => sendToAgentOf(principal, text),
  }),
})
```

## Philosophy

Ideally, this library should not need to exist. Prefer native MCP Events wherever they work, and remove the polyfill once your agents no longer need it.

## Installation

Not on npm yet. After the release, for an app with the TypeScript MCP server SDK 2.6.x and Node.js 24 or later:

```sh
pnpm add @mcp-events-polyfill/tools @modelcontextprotocol/client@~2.6.0
```

## Packages

- [tools](packages/tools/README.md) — the polyfill: `createEventsBridge` and `registerEventsTools`. **Start here**
- [core](packages/core/README.md) — keep events of any source, without MCP Events, for an agent to read by ID
- [muse-connector](packages/muse-connector/README.md) — send messages to your Muse, from serverless hosts too (not published yet)

Two more are used inside those:

- [pipe](packages/pipe/README.md) — the MCP Events client inside of tools
- [noise-xx-aesgcm](packages/noise-xx-aesgcm/README.md) — the encrypted channel inside of muse-connector

## Roadmap

### v0.0.1

- [x] Core
- [x] MCP tools
- [x] Webhook support
- [x] Runnable examples
- [x] Documentation
- [ ] Publish to npm

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md), [architecture](docs/architecture.md), [design principles](docs/principles.md) and [terms](docs/terms.md) (in Japanese), [security guidance](docs/security.md) and [webhook signing secrets](packages/pipe/README.md#webhook-signing-secrets). Report vulnerabilities via [SECURITY.md](SECURITY.md). Please update both READMEs together.

## License

[MIT](./LICENSE)
