# mcp-events-bridge

Proposed v0.0.1 entry point combining [core](https://github.com/SotaTne/mcp-events-bridge/blob/main/packages/core/README.md) and [tools](https://github.com/SotaTne/mcp-events-bridge/blob/main/packages/tools/README.md).

```ts
import { createBridge, formatEventRef } from 'mcp-events-bridge'

const bridge = createBridge({ store })
bridge.registerTools(server)

const ref = await bridge.publish(event)
await deliver(formatEventRef(ref))
```

The application supplies the store, MCP server, trusted event and delivery function. Omit the store for an in-memory demo. Use `bridge.fetch(ref.id)` for direct access in application code.

Keep existing native delivery paths for other recipients. The [webhook package](https://github.com/SotaTne/mcp-events-bridge/blob/main/packages/webhook/README.md) is optional. See the [project README](https://github.com/SotaTne/mcp-events-bridge/blob/main/README.md) for the full example.
