# mcp-events-bridge

English | [日本語](./README-ja.md)

Give agents that support MCP tools—even without [MCP Events (SEP-3415)](https://modelcontextprotocol.io/seps/3415-events-extension) support—a way to fetch event payloads by ID. Your app sends a short reference through a channel the agent can read.

**Status** • v0.0.1 is implemented and tested. It is not published to npm yet.

## Philosophy

Ideally, this library should not need to exist. Prefer native MCP Events delivery when it works. Opt in for individual recipients and remove the bridge when they no longer need it. The application decides when to use it.

## Installation

For apps already using the TypeScript MCP server SDK, once published. Install only `@mcp-events-bridge/core` where you publish events without an MCP server.

```sh
pnpm add @mcp-events-bridge/core @mcp-events-bridge/tools
```

To receive an MCP server's events by webhook, also install `@mcp-events-bridge/webhook-client` (see [Packages](#packages)).

## Quick start

```ts
import { McpServer } from '@modelcontextprotocol/server'
import { createBridge, formatEventRef } from '@mcp-events-bridge/core'
import { registerTools } from '@mcp-events-bridge/tools'

const server = new McpServer({ name: 'example', version: '0.0.1' })
const bridge = createBridge({ toolName: 'github_events_fetch' })
registerTools(server, bridge)

const ref = await bridge.publish({
  name: 'github.push',
  data: { ref: 'refs/heads/main' },
})

console.log(formatEventRef(ref))
```

Example notification with a shortened ID:

```text
[mcp-events:github_events_fetch] github.push id=evt_123
```

## How it works

1. `publish` saves the payload and returns `{ id, name, tool }`. It sends nothing.
2. Your app sends the reference as structured data or as text via `formatEventRef`. Use a trusted event label.
3. The agent calls `github_events_fetch` with `{ "id": "evt_123" }`. The tool name tells the agent where to fetch the event when the notification arrives outside MCP.

Specify a unique `toolName` for each bridge. The fetch tool is a regular MCP tool. The default store lives in memory. For multiple processes, use shared storage and enforce access on every read. Treat fetched data as untrusted.

## Packages

- [core](packages/core/README.md) — store events and format references
- [tools](packages/tools/README.md) — register the fetch tool on an existing server
- [webhook-client](packages/webhook-client/README.md) — optional: subscribe to an MCP server's events by webhook, with the official [MCP Events](https://modelcontextprotocol.io/seps/3415-events-extension) client on SDK 2.5
- [webhook-server](packages/webhook-server/README.md) — optional: emit MCP Events from your own MCP server, with the official server extension on SDK 2.5

## Examples

- [examples/minimal](examples/minimal/src/index.ts) — publish an event and print its reference
- [examples/hono](examples/hono/src/index.ts) — serve the fetch tool over Streamable HTTP with Hono
- [tests/integration/webhook.test.ts](tests/integration/webhook.test.ts) — receive an MCP server's event by webhook, publish it and fetch it as an agent

## Roadmap

### v0.0.1

- [x] Core
- [x] MCP tools
- [x] Webhook support
- [x] Runnable examples
- [x] Documentation
- [ ] Publish to npm

### Future

- [ ] Deprecate `@mcp-events-bridge/webhook-client` and `@mcp-events-bridge/webhook-server` once SDK 2.6 ships MCP Events ([SDK PR #3209](https://github.com/modelcontextprotocol/typescript-sdk/pull/3209)). Migrating is a one-line import change.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md), [architecture](docs/architecture.md) and [security guidance](docs/security.md). Report vulnerabilities via [SECURITY.md](SECURITY.md). Please update both READMEs together.

## License

[MIT](./LICENSE)
