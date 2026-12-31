# Shopping list

A shopping list for a household. When someone adds something, the agents of the others are told, even if those agents do not support MCP Events.

> You: Tell me when something is added to the shopping list.
>
> _Bob adds milk on the page._
>
> Agent: Bob added milk. Do you want to pick it up on the way home?

It runs on Cloudflare Workers, so your computer can be off.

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
3. Open <http://localhost:8787/#bob-token> and add milk.
4. Open <http://localhost:8787/#alice-token>. It shows the message for Alice's agent.

The page stands in for the agent, as nothing connects the two yet. Paste the message to your agent and it reads the event. To have messages arrive by themselves, use Muse as below, or a [connector](../../packages/tools/README.md#connectors) of your own in `#createConnector`.

## Send to your Muse

Not tried with a real Muse yet. You need a [pairing](../../packages/muse-connector/README.md#pair-with-muse) of your own Muse, saved outside this repository as `pairing.json` with `nodeId`, `accessToken`, `refreshToken` and `sdkToken`.

1. Put the server where Muse can reach it. Give every member a long random token, such as from `openssl rand -hex 32`:

   ```sh
   pnpm run deploy
   pnpm wrangler secret put MEMBERS
   pnpm wrangler secret put WEBHOOK_MASTER_SECRET
   ```

2. Hand over the pairing. The server refreshes it from now on, so nothing else may:

   ```sh
   curl -X PUT https://YOUR-WORKER/api/muse -H "Authorization: Bearer YOUR-TOKEN" -d @pairing.json
   ```

3. Add `https://YOUR-WORKER/mcp` to Muse as a connector, with the same token. Then ask Muse to tell you when something is added.

Muse may be asleep. The server then wakes it up and sends the message again, every minute for up to 5 times.

## Where to look

| File | What it does |
| --- | --- |
| `src/shopping-server.ts` | The list, its MCP tools, the event, and the bridge. **Start here** |
| `src/stores.ts` | Keeps subscriptions and events |
| `src/index.ts` | Runs it on Workers: who is asking, where messages go, and when to try again |
| `public/index.html` | The page |

Left out to stay small: signing in with an account, and deleting old events.
