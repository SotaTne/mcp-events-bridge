import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { createEventsBridge } from '@mcp-events-polyfill/tools'
import { z } from 'zod/v4'

/** A webhook bridge to a server of its own. */
export function createWebhookBridge() {
  const bridge = createEventsBridge({
    modes: ['webhook'],
    fetch: (request, authInfo) => mcpHandler.fetch(request, { authInfo }),
    webhookMasterSecret: 'a-master-secret-of-32-characters',
    principalOf: (authInfo) => authInfo?.clientId,
    notify() {},
  })
  const events = new EventsExtension({
    getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
    webhookTtlMs: 600_000,
    webhookSender: bridge.createWebhookSender(),
  })
  events.registerEvent('todo.created', {
    emitOnly: true,
    inputSchema: z.object({ project: z.string() }),
    payloadSchema: z.object({}),
  })
  const mcpHandler = createMcpHandler(
    () => new McpServer({ name: 'todo', version: '1' }, { extensions: [events] }),
  )
  return bridge
}
