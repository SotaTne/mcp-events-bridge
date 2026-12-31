# Shopping list

A shopping list for a household. When someone adds something, the agents of the others are told, even if those agents do not support MCP Events.

> You: Tell me when something is added to the shopping list.
>
> _Bob adds milk on the page._
>
> Agent: Bob added milk. Do you want to pick it up on the way home?

It is built with [Hono](https://hono.dev) and Hono JSX, and runs on Cloudflare Workers, so your computer can be off.

Agents of both kinds use the same list and the same event:

| Your agent | Connect it to | How it hears of an event |
| --- | --- | --- |
| Supports MCP Events, such as dots | `/mcp` | By webhook, push or poll, whichever it uses |
| Does not, such as Muse or Claude Code | `/mcp/polyfill` | A message through a connector, or it asks with `events_poll` |

Once your agent supports MCP Events, change the address to `/mcp` and the polyfill is out of the way.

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
   claude mcp add --transport http shopping-list http://localhost:8787/mcp/polyfill --header "Authorization: Bearer alice-token"
   ```

2. Ask it: "Tell me when something is added to the shopping list."
3. Open <http://localhost:8787>, sign in as Bob with `bob-token`, and add milk.
4. Sign out, and sign in as Alice with `alice-token`. The page shows the message for Alice's agent.

The page stands in for the agent, as nothing connects the two yet. Paste the message to your agent and it reads the event. To have messages arrive by themselves, connect Muse as below, or return a [connector](../../packages/tools/README.md#connectors) of your own from `#createConnector`.

## Send to your Muse

Not tried with a real Muse yet. You need a [pairing](../../packages/muse-connector/README.md#pair-with-muse) of your own Muse.

1. Put the server where Muse can reach it. Give every member a long random token, such as from `openssl rand -hex 32`:

   ```sh
   pnpm run deploy
   pnpm wrangler secret put MEMBERS
   pnpm wrangler secret put WEBHOOK_MASTER_SECRET
   ```

2. Sign in, and enter the pairing under **Settings**. The server refreshes it from now on, so nothing else may.
3. Add `https://YOUR-WORKER/mcp/polyfill` to Muse as a connector, with the same token. Then ask Muse to tell you when something is added.

Muse may be asleep. The server then wakes it up and sends the message again, every minute for up to 5 times.

## Connect dots

**Not possible yet.** ChatGPT does not take a fixed token for a server of your own, but wants [OAuth](https://developers.openai.com/plugins/build/auth), which this example does not have. The other half is there: dots receives events [by webhook](https://developers.openai.com/plugins/build/mcp-events), and `/mcp` sends them.

## How each way works on Workers

Nothing stays awake on Workers, so this follows [what the SDK advises](https://ts.sdk.modelcontextprotocol.io/v2/servers/events.html):

- **Poll and push** read a log in the storage, from where the agent got to. So it gets what it missed.
- **Webhooks** go out the moment something is added. One that fails is sent again later, by an alarm.
- **The polyfill** offers poll and webhook, but not push. A subscription by push lives in the memory of the server, which Workers clear when nobody uses the list. The agent gets the same message either way.

## Where to look

| File | What it does |
| --- | --- |
| `src/shopping-server.ts` | The list, its MCP tools, the event, and the bridge. **Start here** |
| `src/household.ts` | A Durable Object with everything the household shares. Says where messages go, and when to try again |
| `src/stores.ts` | Keeps subscriptions, events and the log |
| `src/send-webhook.ts` | Sends webhooks to agents that support MCP Events |
| `src/index.tsx` | The routes, and who is asking |
| `src/pages.tsx` | The pages |

Left out to stay small: signing in with an account, and deleting old events.
