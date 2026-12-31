# Shopping list, by webhook and poll

A shopping list for a household. When someone adds something, the agents of the others are told, even if those agents do not support MCP Events.

> You: Tell me when something is added to the shopping list.
>
> _Bob adds milk on the page._
>
> Agent: Bob added milk. Do you want to pick it up on the way home?

It is built with [Hono](https://hono.dev) and [daisyUI](https://daisyui.com), and runs on Cloudflare Workers, so your computer can be off.

Every agent connects to the same address, `/mcp`:

| Your agent | How it hears of an event |
| --- | --- |
| dots, which supports MCP Events | By webhook |
| Claude Code, [with MCP Events turned on](https://code.claude.com/docs/en/mcp#mcp-events) | By poll |
| Muse, which does not support them | A message, through the polyfill and its Muse connector |
| Any other without them | It asks with `events_poll`, a tool of the polyfill |

There is no push, as that needs a server that keeps running, and Workers stop when nobody uses them. For that, see [the example with push only](../shopping-list-only-push/README.md).

For an agent without MCP Events, it goes like this:

```mermaid
sequenceDiagram
  participant A as Your agent
  participant S as This server
  participant B as Bob
  A->>S: events_subscribe(item.added)
  B->>S: adds milk
  S->>A: a message with the ID of the event
  A->>S: events_read_by_id(id)
  S-->>A: milk, added by Bob
```

## Try it

In the root of this repository, with nothing to sign up for:

```sh
pnpm install
cd examples/shopping-list-webhook-poll
cp .dev.vars.example .dev.vars
pnpm dev
```

1. Connect an agent as Alice. With Claude Code, for example:

   ```sh
   claude mcp add --transport http shopping-list http://localhost:8787/mcp --header "Authorization: Bearer alice-token"
   ```

2. Ask it: "Tell me when something is added to the shopping list."
3. Open <http://localhost:8787>, sign in as `bob` with the password `bob-token`, and add milk.
4. Ask your agent: "Is there anything new?" It asks with `events_poll`.

To be told without asking, connect Muse as below, or return a [connector](../../packages/tools/README.md#connectors) of your own from `createConnector`.

## Send to your Muse

Not tried with a real Muse yet. You need a [pairing](../../packages/muse-connector/README.md#pair-with-muse) of your own Muse.

1. Put the server where Muse can reach it, and set the values of [`.dev.vars.example`](.dev.vars.example). Give every member a long random token, such as from `openssl rand -hex 32`:

   ```sh
   pnpm run deploy
   pnpm wrangler secret put MEMBERS
   pnpm wrangler secret put WEBHOOK_MASTER_SECRET
   pnpm wrangler secret put MUSE_PAIRINGS
   ```

2. The server refreshes the pairing from now on, so nothing else may.
3. Add `https://YOUR-WORKER/mcp` to Muse as a connector, with the token of that member. Then ask Muse to tell you when something is added.

Muse may be asleep. The server then wakes it up and sends the message again, for about 2 minutes.

## Connect dots

**Not possible yet.** ChatGPT does not take a fixed token for a server of your own, but wants [OAuth](https://developers.openai.com/plugins/build/auth), which this example does not have. The other half is there: dots receives events [by webhook](https://developers.openai.com/plugins/build/mcp-events), and `/mcp` sends them.

## How it works on Workers

The app runs in the Worker, which remembers nothing between requests. What has to last is in a Durable Object. This follows [what the SDK advises](https://ts.sdk.modelcontextprotocol.io/v2/servers/events.html):

- **Webhooks** go out the moment something is added. One that fails is sent again after 1 and 5 seconds, as a Worker goes on for only about 30 seconds after it answered.
- **Poll** only finds what was added since the Worker woke up. Workers rest when nobody uses them, so an agent that has to hear of everything should subscribe, or look at the list.
- **Messages to Muse** are sent by an alarm of the Durable Object, as Muse can take longer to wake up.

## Do the same in your own server

Read [`src/server.ts`](src/server.ts) from top to bottom:

1. Create the bridge, and say how to send a message to an agent. Here that is Muse, but it can be [anything that takes a message](../../packages/tools/README.md#connectors).
2. Register your event, and emit it when it happens.
3. Give your MCP server the event as an extension, and call `registerEventsTools`.
4. Serve it as you do now.

`src/storage.ts` has the two stores that both need on Workers, next to the list itself. The page for people is in `src/page.tsx`, and has nothing to do with events.

Left out to stay small: signing in with an account, and deleting old events.
