# Shopping list, by push only

A shopping list for a household, on a server of your own that keeps running. When someone adds something, the agents of the others are told, even if those agents do not support MCP Events.

It is built with [Hono](https://hono.dev) and [daisyUI](https://daisyui.com), and runs on Node.js. Every agent connects to the same address, `/mcp`:

| Your agent | How it hears of an event |
| --- | --- |
| Claude Code, [with MCP Events turned on](https://code.claude.com/docs/en/mcp#mcp-events) | By push. The polyfill has no part in it |
| Muse, which does not support them | A message, through the polyfill and its Muse connector |

```mermaid
sequenceDiagram
  participant C as Claude Code
  participant S as This server
  participant M as Muse
  C->>S: events/stream(item.added)
  M->>S: events_subscribe(item.added)
  Note over S: Bob adds milk
  S->>C: milk, added by Bob
  S->>M: a message with the ID of the event
  M->>S: events_read_by_id(id)
  S-->>M: milk, added by Bob
```

## Try it with Claude Code

Not tried with the MCP Events of a real Claude Code yet, only with the client of the MCP SDK. Its page on MCP Events lists the plan and version you need.

1. In the root of this repository:

   ```sh
   pnpm install
   cd examples/shopping-list-only-push
   cp .env.example .env
   pnpm start
   ```

2. In another terminal, connect Claude Code as Alice:

   ```sh
   claude mcp add --transport http shopping-list http://localhost:8787/mcp --header "Authorization: Bearer alice-token"
   CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS=1 claude
   ```

3. Ask it: "Subscribe to item.added with your own MCP events." If it uses `events_subscribe` instead, that is a tool of the polyfill, which only reaches a Muse. Then check that you have [what MCP Events need](https://code.claude.com/docs/en/mcp#mcp-events).
4. Open <http://localhost:8787>, sign in as `bob` with the password `bob-token`, and add milk.

## Send to your Muse

Not tried with a real Muse yet. You need a [pairing](../../packages/muse-connector/README.md#pair-with-muse) of your own Muse.

1. Put the pairing in `muse.jsonl`, by the name of the member. The server refreshes it from now on, so nothing else may. Keep the file private, as it lets anyone write to your Muse:

   ```json
   { "alice": { "nodeId": "...", "accessToken": "...", "refreshToken": "...", "sdkToken": "..." } }
   ```

2. Give every member in `.env` a long random token, such as from `openssl rand -hex 32`, and start the server.
3. Muse has to reach your server, which only listens on your own computer. With [ngrok](https://ngrok.com), for example:

   ```sh
   ngrok http 8787
   ```

4. Add `https://YOUR-NAME.ngrok-free.app/mcp`, with the address that ngrok shows, to Muse as a connector, with the token of that member. Then ask Muse to tell you when something is added.
5. Open the page on <http://localhost:8787>, not through ngrok, and add something as another member.

Muse may be asleep. The server then wakes it up and sends the message again, every 30 seconds for up to 5 times.

## When the server restarts

The list stays, but subscriptions are gone, and nobody is told what was added in between. Muse has to subscribe again, which it can see with `events_status`.

## Why not on Cloudflare Workers

Because of the cost. Push needs a server that keeps running. On Cloudflare that is a Durable Object that never rests, and [you pay for all the time it is awake](https://developers.cloudflare.com/durable-objects/platform/pricing/).

By the prices of December 2026, one of them fits in what the paid plan includes. But 100 of them, one for each household, come to about $400 a month, even when nobody adds anything. That is not practical for a shopping list. On Workers, use [webhooks](../shopping-list-only-webhook/README.md), where the Durable Object rests until something happens.

## Do the same in your own server

All of it is in [`src/server.ts`](src/server.ts), to read from top to bottom:

1. Register your event, and emit it when it happens.
2. Create the bridge, and say how to send a message to an agent. Here that is Muse, but it can be [anything that takes a message](../../packages/tools/README.md#connectors).
3. Give your MCP server the event as an extension, and call `registerEventsTools`.
4. Serve it as you do now.

The page for people is in `src/page.tsx`, and has nothing to do with events.
