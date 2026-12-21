# Pipe integration tests

Run `pnpm --filter 'pipe-*-tests' test` from the repository root. Each suite imports the public Pipe package and declares its own dependencies.

| Suite | Boundary | Run one suite |
| --- | --- | --- |
| [local](local/) | In-process MCP handler, including push, poll and webhook delivery | `pnpm --filter pipe-local-tests test` |
| [hono](hono/http.test.ts) | Hono on a Node.js loopback HTTP server | `pnpm --filter pipe-hono-tests test` |
| [workers](workers/README.md) | Durable Objects in local workerd | `pnpm --filter pipe-workers-tests test` |

Unit tests live beside the [Pipe source](../../packages/pipe/src/). Run them with `pnpm --filter @mcp-events-bridge/pipe test`.
