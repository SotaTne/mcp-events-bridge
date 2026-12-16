# mcp-events-bridge

English | [日本語](./README-ja.md)

Give agents that support MCP tools—even without [MCP Events (SEP-3415)](https://modelcontextprotocol.io/seps/3415-events-extension) support—a way to fetch event payloads by ID. Your app sends a short reference through a channel the agent can read.

**Status** • Design for v0.0.1. The examples describe the proposed API. Implementation and npm publication are pending.

## Philosophy

Ideally, this library should not need to exist. Prefer native MCP Events delivery when it works. Opt in for individual recipients and remove the bridge when they no longer need it. The application decides when to use it.

## Installation

Planned commands after release, for apps already using the TypeScript MCP server SDK. Install only `@mcp-events-bridge/core` where you publish events without an MCP server.

```sh
pnpm add @mcp-events-bridge/core @mcp-events-bridge/tools
```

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
- [webhook](packages/webhook/README.md) — optional temporary MCP Events webhook polyfill matching [SDK PR #3209](https://github.com/modelcontextprotocol/typescript-sdk/pull/3209)

## Roadmap

### v0.0.1

- [ ] Core
- [ ] MCP tools
- [ ] Webhook support
- [ ] Runnable examples
- [ ] Documentation
- [ ] Publish to npm

### Future

- [ ] Retire `@mcp-events-bridge/webhook` once [SDK PR #3209](https://github.com/modelcontextprotocol/typescript-sdk/pull/3209) is released and verified compatible with a single import change.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md), [architecture](docs/architecture.md) and [security guidance](docs/security.md). Report vulnerabilities via [SECURITY.md](SECURITY.md). Please update both READMEs together.

## License

[MIT](./LICENSE)
