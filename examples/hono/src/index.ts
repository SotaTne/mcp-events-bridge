import { createMcpHonoApp } from '@modelcontextprotocol/hono'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import {
  createEventKeeper,
  createMemoryStore,
  formatEventRef,
  type EventStore,
  type StoredEvent,
} from '@mcp-events-polyfill/core'
import { registerReadTool } from '@mcp-events-polyfill/tools'

// Single-tenant example: one shared store across per-request McpServer instances.
export function createApp(store: EventStore = createMemoryStore()) {
  const app = createMcpHonoApp()
  const keeper = createEventKeeper({ toolName: 'hono_events_read_by_id', store })

  const mcpHandler = createMcpHandler(() => {
    const server = new McpServer({ name: 'hono-example', version: '0.0.1' })
    registerReadTool(server, keeper)
    return server
  })

  app.all('/mcp', (c) => mcpHandler.fetch(c.req.raw))

  return { app, keeper }
}

// Multi-tenant pattern: bind the store to the verified tenant on every read and write.
export function createScopedStore(backing: Map<string, StoredEvent>, tenantId: string): EventStore {
  return {
    async put(id, event) {
      backing.set(`${tenantId}:${id}`, event)
    },
    async get(id) {
      return backing.get(`${tenantId}:${id}`) ?? null
    },
  }
}

export async function demo() {
  const { app, keeper } = createApp()
  const ref = await keeper.keep({
    name: 'github.push',
    data: { ref: 'refs/heads/main' },
  })
  console.log(formatEventRef(ref))
  return app
}
