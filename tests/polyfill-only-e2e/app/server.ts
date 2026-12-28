import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { createEventsBridge } from '@mcp-events-polyfill/tools'
import { z } from 'zod/v4'

export const authOf = (user: string): AuthInfo => ({ clientId: user, token: user, scopes: [] })

/** A todo server with a webhook bridge to it, and the IDs the bridge told users of. */
export function startServer() {
  const notifiedIds: string[] = []
  const bridge = createEventsBridge({
    modes: ['webhook'],
    fetch: (request, authInfo) => mcpHandler.fetch(request, { authInfo }),
    webhookMasterSecret: 'a-master-secret-of-32-characters',
    principalOf: (authInfo) => authInfo?.clientId,
    notify: ({ id }) => void notifiedIds.push(id),
  })
  const events = new EventsExtension({
    getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
    webhookTtlMs: 600_000,
    webhookSender: bridge.createWebhookSender(),
  })
  const created = events.registerEvent('todo.created', {
    emitOnly: true,
    inputSchema: z.object({ project: z.string() }),
    payloadSchema: z.object({ title: z.string() }),
  })
  const mcpHandler = createMcpHandler(
    () => new McpServer({ name: 'todo', version: '1' }, { extensions: [events] }),
  )
  return {
    bridge,
    notifiedIds,
    /** Creates a todo, and waits until every subscriber has it. */
    async create(title: string) {
      await created.emit({ data: { title } })
      await events.settled()
    },
  }
}
