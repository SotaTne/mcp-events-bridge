# @mcp-events-bridge/tools

Proposed v0.0.1 API. Add an ordinary MCP tool to an existing server.

```ts
import { createBridge } from '@mcp-events-bridge/core'
import { registerTools } from '@mcp-events-bridge/tools'

const bridge = createBridge({ store, toolName: 'github_events_fetch' })
registerTools(server, bridge)
```

Register once per server instance. The default tool name is `events_fetch`. Use a distinct name for each bridge visible to the agent. The name must match the tool field in the reference.

The read-only tool takes `{ "id": "evt_123" }` and returns the authorized stored event as external data. Missing or inaccessible events must not reveal another user's data. Enforce [access controls](https://github.com/SotaTne/mcp-events-bridge/blob/main/docs/security.md) before returning a payload.

This tool does not subscribe to events or implement an Events protocol method.
