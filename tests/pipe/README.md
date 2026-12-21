# Pipe integration tests

Run `pnpm --filter 'pipe-*-tests' test` from the repository root. Each suite imports the public Pipe package and declares its own dependencies.

| Suite | Boundary | Run one suite |
| --- | --- | --- |
| [local](local/) | In-process MCP handler, including push, poll and webhook delivery | `pnpm --filter pipe-local-tests test` |
| [hono](hono/tests/http.test.ts) | Hono on a Node.js loopback HTTP server | `pnpm --filter pipe-hono-tests test` |
| [workers](workers/README.md) | Durable Objects in local workerd | `pnpm --filter pipe-workers-tests test` |

Unit tests live beside the [Pipe source](../../packages/pipe/src/). Run them with `pnpm --filter @mcp-events-bridge/pipe test`.

## Reading a suite

Start in `tests/`. Each case exercises one observable outcome. A cursor, subscription or restart can require several setup steps. Keep the assertion about the operation under test in the case itself. Put servers, routes, credentials and storage adapters in `app/`. Test-only instrumentation and cleanup stay in `tests/`.

| Operation | Where to look |
| --- | --- |
| Shared webhook verification budget | [verification](local/tests/verification.test.ts) |
| Local discovery, polling and replay | [poll](local/tests/poll.test.ts) |
| Live subscriptions and cancellation | [push](local/tests/push.test.ts) |
| SDK calls, network use and cleanup | [requests](local/tests/requests.test.ts) |
| Subscription grants and signed callbacks | [subscriptions](local/tests/webhook.test.ts) and [delivery](local/tests/delivery.test.ts) |
| HTTP auth, listing, polling and streaming | [Hono](hono/tests/http.test.ts) |
| RPC and restart behavior | [lifecycle](workers/tests/lifecycle.test.ts) |
| HTTP stream and disconnect | [stream](workers/tests/stream.test.ts) |
| Secret persistence and rollback | [storage](workers/tests/secrets.test.ts) |
