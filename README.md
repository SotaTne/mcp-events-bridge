# mcp-events-polyfill

English | [日本語](./README-ja.md)

Let agents without [MCP Events (SEP-3415)](https://modelcontextprotocol.io/seps/3415-events-extension) support use events through ordinary MCP tools. You add it on the server side. The agent needs no change, only the ability to call MCP tools. Your app tells the agent about an event with a short reference, through a channel the agent can read, and the agent reads the payload by its ID.

[Architecture and sequence diagrams](docs/architecture.md)

Use [Pipe](packages/pipe/README.md) directly for SDK 2.6.x polling, push and webhooks. The example below registers the read tool.

## Philosophy

Ideally, this library should not need to exist. Prefer native MCP Events delivery when it works. Opt in for individual recipients and remove the polyfill when they no longer need it. The application decides when to use it.

## Installation

Planned commands after release, for apps already using the TypeScript MCP server SDK. Install only `@mcp-events-polyfill/core` where you keep events without an MCP server.

```sh
pnpm add @mcp-events-polyfill/core @mcp-events-polyfill/tools @modelcontextprotocol/client@~2.6.0
```

## Quick start

```ts
import { McpServer } from '@modelcontextprotocol/server'
import { createEventInbox, formatEventRef } from '@mcp-events-polyfill/core'
import { registerReadTool } from '@mcp-events-polyfill/tools'

const server = new McpServer({ name: 'example', version: '0.0.1' })
const inbox = createEventInbox({ toolName: 'github_events_read_by_id' })
registerReadTool(server, inbox)

const ref = await inbox.put({
  name: 'github.push',
  data: { ref: 'refs/heads/main' },
})

console.log(formatEventRef(ref))
```

Example notification with a shortened ID:

```text
[mcp-events:github_events_read_by_id] github.push id=evt_123
```

## How it works

1. `keep` saves the payload and returns `{ id, name, tool }`. It sends nothing.
2. Your app sends the reference as structured data or as text via `formatEventRef`. Use a trusted event label.
3. The agent calls `github_events_read_by_id` with `{ "id": "evt_123" }`. The tool name tells the agent where to read the event when the notification arrives outside MCP.

Specify a unique `toolName` for each inbox. The read tool is a regular MCP tool. The default store lives in memory. For multiple processes, use shared storage and enforce access on every read. Treat what it reads as untrusted.

## Packages

- [core](packages/core/README.md) — store events and format references
- [tools](packages/tools/README.md) — register the read tool, or tools to list, poll and subscribe to MCP Events, on an existing server
- [pipe](packages/pipe/README.md) — call Events through SDK 2.6.x (list, poll, push and webhooks)
- [muse-connector](packages/muse-connector/README.md) — send notifications to your Muse, from serverless hosts too (not published yet)
- [noise-xx-aesgcm](packages/noise-xx-aesgcm/README.md) — the encrypted channel it uses, on its own (not published yet)

## Example

A shopping list: when someone in your household adds something, your agent hears of it. There are three, one for each way to deliver an event.

- [By webhook only](examples/shopping-list-only-webhook/README.md), on Cloudflare Workers — for dots and Muse
- [By poll only](examples/shopping-list-only-poll/README.md), on Cloudflare Workers — for any agent, which asks by itself
- [By push only](examples/shopping-list-only-push/README.md), on a Node.js server of your own — for Claude Code and Muse

## Roadmap

### v0.0.1

- [x] Core
- [ ] MCP tools
- [x] Webhook support
- [x] Runnable examples
- [ ] Documentation
- [ ] Publish to npm

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md), [design principles](docs/principles.md) and [terms](docs/terms.md) (in Japanese), [architecture](docs/architecture.md), [security guidance](docs/security.md) and [webhook signing secrets](packages/pipe/README.md#webhook-signing-secrets). Report vulnerabilities via [SECURITY.md](SECURITY.md). Please update both READMEs together.

## License

[MIT](./LICENSE)
