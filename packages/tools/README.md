# @mcp-events-bridge/tools

## Fetch only

Add an ordinary MCP tool to an existing server.

```ts
import { createBridge } from '@mcp-events-bridge/core'
import { registerTools } from '@mcp-events-bridge/tools'

const bridge = createBridge({ store, toolName: 'github_events_fetch' })
registerTools(server, bridge)
```

Register once per server instance. Use a distinct `toolName` for each bridge visible to the agent. The name must match the `tool` field in the reference.

The read-only tool (`readOnlyHint: true`, `idempotentHint: true`, `destructiveHint: false`, `openWorldHint: false`) takes `{ "id": "evt_123" }` and returns the authorized `StoredEvent` in both `content` (JSON text) and `structuredContent` as external data. Missing or expired events return `isError: true` without revealing another user's data. Enforce [access controls](../../docs/security.md) before returning a payload.

This tool does not subscribe to events or implement an Events protocol method.

## Events tools (SDK 2.6.x)

> **Design proposal.** The following example describes a possible future adapter. This package currently exports `registerTools` for retrieval only. Use [Pipe directly](../pipe/README.md) for Events operations today.

Use the official MCP server SDK 2.6.x in a long-running process. Create the extension and bridge once, then register tools on every server instance. This example assumes the app supplies an authenticated identity resolver, store, notifier and error reporter.

```ts
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { formatEventRef } from '@mcp-events-bridge/core'
import { createEventsTools } from '@mcp-events-bridge/tools'

const events = new EventsExtension({ getPrincipal })
// Register event definitions on events, including per-recipient access checks.
const bridge = createEventsTools({
  events,
  getPrincipal,
  store,
  onPublish: (ref, { principal }) => notify(principal, formatEventRef(ref)),
  onError: reportError,
})

const handler = createMcpHandler(() => {
  const server = new McpServer({ name: 'todo', version: '1.0.0' }, { extensions: [events] })
  bridge.registerTools(server)
  return server
})
```

Pass verified `authInfo` to `handler.fetch(request, { authInfo })`. Use the same resolver on both sides. Derive the principal solely from verified authInfo, including tenant, user and any authorization boundary. OAuth client IDs can be shared by many users. Enforce event access in the event definition. Keep notifications free of payload fields.

| Tool | Input | Result |
| --- | --- | --- |
| events_list | Optional cursor | Events available in the selected modes on this page. Follow nextCursor even for an empty page. |
| events_poll | Official events/poll params including nullable cursor, maxAgeMs and maxEvents | PollEventsResult from one SDK request |
| events_subscribe | name, optional arguments, cursor and maxAgeMs | id, name and active status |
| events_unsubscribe | Same name and arguments | inactive status |
| events_fetch | id from the notification | Stored event scoped to the caller |

Repeated subscriptions with the same principal, name and arguments reuse the original subscription and credentials. Cancel first to change the cursor or renew credentials. Call `await bridge.close()` at shutdown. Use a dedicated store whose keys are opaque strings. The default store is in memory. See [operational limits](../../docs/architecture.md).

The default modes are subscribe and poll. Set `modes: ['poll']` for list and poll alone, omitting store and onPublish. Set `modes: ['subscribe']` for list, subscribe, unsubscribe and fetch. Subscriptions require push support. Polling never creates a bridge subscription.
