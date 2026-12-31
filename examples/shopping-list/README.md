# Shopping list

A shopping list for a household. When someone adds something, the agents of the others are told, even if those agents do not support MCP Events.

> You: Tell me when something is added to the shopping list.
>
> _Bob adds milk on the page._
>
> Agent: Bob added milk. Do you want to pick it up on the way home?

It is built with [Hono](https://hono.dev) and Tailwind CSS, and runs on Cloudflare Workers, so your computer can be off.

Every agent connects to the same address, `/mcp`:

| Your agent | How it hears of an event |
| --- | --- |
| Supports MCP Events, such as dots | By webhook, push or poll, whichever it uses |
| Does not, such as Muse or Claude Code | A message through a connector, or it asks with `events_poll`. It uses the `events_*` tools of the polyfill |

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
cd examples/shopping-list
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

To be told without asking, connect Muse as below, or return a [connector](../../packages/tools/README.md#connectors) of your own from `#createConnector`.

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

## How each way works on Workers

Nothing stays awake on Workers, so this follows [what the SDK advises](https://ts.sdk.modelcontextprotocol.io/v2/servers/events.html):

- **Poll and push** look at the list, from where the agent got to. So it also gets what was added while it was away.
- **Webhooks** go out the moment something is added. The SDK sends one that fails again, as long as the server is awake.
- **The polyfill** offers poll and webhook, but not push. A subscription by push lives in the memory of the server, which Workers clear when nobody uses the list. The agent gets the same message either way.

## Where to look

| File | What it does |
| --- | --- |
| `src/events.ts` | The event, and the polyfill. **Start here** |
| `src/app.tsx` | The routes and the MCP tools |
| `src/household.ts` | The Worker. Says how to reach Muse, and tries again when it sleeps |
| `src/stores.ts` | Keeps subscriptions and events |
| `src/list.ts`, `src/page.tsx` | The list and its page |

Left out to stay small: signing in with an account, and deleting old events.
