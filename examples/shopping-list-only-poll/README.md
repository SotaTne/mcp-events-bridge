# Shopping list, by poll only

A shopping list for a household. An agent asks what the others added since it last asked, even if it does not support MCP Events.

> You: Is there anything new on the shopping list?
>
> Agent: Bob added milk. Do you want to pick it up on the way home?

It is built with [Hono](https://hono.dev) and [daisyUI](https://daisyui.com), and runs on Cloudflare Workers, so your computer can be off.

The event is written as the MCP SDK asks for. For agents without MCP Events, the polyfill adds two calls to that: `createEventsBridge` and `registerEventsTools`. It has nothing to store.

Every agent connects to the same address, `/mcp`:

| Your agent | How it hears of an event |
| --- | --- |
| Claude Code, [with MCP Events turned on](https://code.claude.com/docs/en/mcp#mcp-events) | It asks by itself. The polyfill has no part in it |
| Any without MCP Events | It asks with `events_poll`, a tool of the polyfill |

```mermaid
sequenceDiagram
  participant A as Your agent
  participant S as This server
  participant B as Bob
  A->>S: events_poll(item.added)
  S-->>A: cursor 5
  B->>S: adds milk
  A->>S: events_poll(item.added, cursor 5)
  S-->>A: milk, added by Bob, and cursor 6
```

## Try it

In the root of this repository, with nothing to sign up for:

```sh
pnpm install
cd examples/shopping-list-only-poll
cp .dev.vars.example .dev.vars
pnpm dev
```

1. Connect an agent as Alice. With Claude Code, for example:

   ```sh
   claude mcp add --transport http shopping-list http://localhost:8787/mcp --header "Authorization: Bearer alice-token"
   ```

2. Ask it: "Start watching the shopping list for new items." It gets a cursor, which says where to go on from.
3. Open <http://localhost:8787>, sign in as `bob` with the password `bob-token`, and add milk.
4. Ask your agent: "Is there anything new?"

## Put it on Workers

Give every member a long random token, such as from `openssl rand -hex 32`:

```sh
pnpm run deploy
pnpm wrangler secret put MEMBERS
```

## Why no webhook and no push

- **Webhooks** need `emit()` on Workers. With `check`, as here, the SDK looks for something new on a timer, which stops when Workers rest. But an event with `emit()` cannot answer poll from your database. So on Workers, choose one of them for each event. The SDK [knows of this](https://github.com/modelcontextprotocol/typescript-sdk/issues/3394). To tell agents without being asked, see [the example with webhooks only](../shopping-list-only-webhook/README.md).
- **Push** needs a server that keeps running, and Workers stop when nobody uses them. See [the example with push only](../shopping-list-only-push/README.md).

## Do the same in your own server

Read [`src/server.ts`](src/server.ts) from top to bottom:

1. Register your event, with a `check` that reads what is new from your database.
2. Create the bridge.
3. Give your MCP server the event as an extension, and call `registerEventsTools`.
4. Serve it as you do now.

The list is in `src/storage.ts`, and the page for people in `src/page.tsx`. Neither has anything to do with events.

Left out to stay small: signing in with an account.
