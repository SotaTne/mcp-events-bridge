# mcp-events-polyfill

English | [日本語](./README-ja.md)

Let agents without [MCP Events (SEP-3415)](https://modelcontextprotocol.io/seps/3415-events-extension) support use events through ordinary MCP tools.

You write your events with the official MCP SDK, as always. Then you add the polyfill to the same server with two calls. The agent needs no change, only the ability to call MCP tools.

## Quick start

### poll

The agent asks what happened. This is all of the code:

```ts
import { createEventsBridge, registerEventsTools } from '@mcp-events-polyfill/tools'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { z } from 'zod'

// Your events, as the MCP SDK asks for.
const events = new EventsExtension()
const todoCreated = events.registerEvent('todo.created', {
  description: 'A to-do was created.',
  payloadSchema: z.object({ title: z.string() }),
  emitOnly: true,
})

// The polyfill. It reaches your own server, on behalf of the agent.
const bridge = createEventsBridge({
  modes: ['poll'],
  fetch: (request, authInfo) => mcp.fetch(request, { authInfo }),
})

const mcp = createMcpHandler(() => {
  const server = new McpServer({ name: 'todo', version: '1.0.0' }, { extensions: [events] })
  registerEventsTools(server, bridge) // The polyfill
  return server
})

// When it happens:
await todoCreated.emit({ data: { title: 'Buy milk' } })
```

Agents that support MCP Events use them as before. The others use two new tools: `events_list` shows what there is, and `events_poll` tells what happened since they last asked.

With users, tell them apart in `getPrincipal`, as the SDK asks for. The polyfill passes on who is calling, and your server decides who may see an event.

### push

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

The message goes through a channel the agent can read, such as its chat. MCP itself has no way to wake up an agent without MCP Events, so you say how to send it, with a [connector](packages/tools/README.md#connectors). It carries only an ID, and the agent reads the event with a tool.

In the code above, replace `events` and `bridge`:

```ts
import type { AuthInfo } from '@modelcontextprotocol/server'

// Who is calling, as your authentication says. The events and the polyfill have to agree on it.
const principalOf = (authInfo?: AuthInfo) => (authInfo?.extra?.userId as string) ?? null

const events = new EventsExtension({ getPrincipal: (ctx) => principalOf(ctx.http?.authInfo) })

const bridge = createEventsBridge({
  modes: ['push'],
  fetch: (request, authInfo) => mcp.fetch(request, { authInfo }),
  principalOf,
  destinationOf: () => undefined, // All agents of a user share their subscriptions
  // How to send a message to the agent of this user. `sendToAgentOf` is yours to write.
  createConnector: ({ principal }) => ({
    sendMessage: ({ text }) => sendToAgentOf(principal, text),
  }),
})
```

The server has to keep running. Subscriptions end when it stops.

### webhook

The agent is told too, but the subscriptions are in your database. So they go on when the process stops, and it runs on serverless hosts. Take `principalOf` from above, and replace `events` and `bridge`. Here `bridge` comes first:

```ts
const bridge = createEventsBridge({
  modes: ['webhook'],
  fetch: (request, authInfo) => mcp.fetch(request, { authInfo }),
  principalOf,
  destinationOf: () => undefined,
  createConnector: ({ principal }) => ({
    sendMessage: ({ text }) => sendToAgentOf(principal, text),
  }),
  store, // Your database: the events until the agent reads them
  webhookStore, // Your database: who is subscribed to what
  webhookMasterSecret: process.env.WEBHOOK_MASTER_SECRET!, // openssl rand -base64 32
})

const events = new EventsExtension({
  getPrincipal: (ctx) => principalOf(ctx.http?.authInfo),
  webhookStore, // The same one
  webhookSender: bridge.createWebhookSender(),
  webhookTtlMs: 30 * 24 * 60 * 60 * 1000, // How long a subscription lasts
})
```

- Both stores are yours to write, for the database you use: [`store`](packages/tools/README.md#the-store) and [`webhookStore`](packages/tools/README.md#subscribe-by-webhook). [The example](examples/shopping-list-only-webhook/src/storage.ts) has both for Cloudflare Workers.
- On serverless hosts, add `replay: false` to the event, and wait for `events.settled()` after `emit`, or the process may stop before the message is sent.
- The webhooks never leave the process, so there is no URL to open to the outside. To also send those of agents with MCP Events, [pass their sender](packages/tools/README.md#subscribe-by-webhook).

### Which to choose

| | `poll` | `webhook` | `push` |
| --- | --- | --- | --- |
| The agent | Asks | Is told | Is told |
| Your server | Any. On serverless hosts, write the event with `check` | Any, serverless too | Has to keep running |
| Example | [Shopping list by poll](examples/shopping-list-only-poll/README.md) | [Shopping list by webhook](examples/shopping-list-only-webhook/README.md) | [Shopping list by push](examples/shopping-list-only-push/README.md) |

`poll` can be combined with one of the others. On serverless hosts, the SDK cannot serve [both poll and webhook](packages/tools/README.md#poll-and-webhook-on-serverless-hosts) well from one event yet.

The examples are the same app in three ways: when someone in your household adds something to the shopping list, your agent hears of it.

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
