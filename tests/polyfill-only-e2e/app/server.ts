import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import { EventsExtension, type WebhookSendRequest } from '@modelcontextprotocol/server/ext/events'
import { createEventPipe } from '@mcp-events-polyfill/pipe'
import { createEventsBridge } from '@mcp-events-polyfill/tools'
import { z } from 'zod/v4'

export const authOf = (user: string): AuthInfo => ({ clientId: user, token: user, scopes: [] })

/** A todo server with a webhook bridge to it. */
export function startServer() {
  /** Whom the bridge told of which event. */
  const notified: { id: string; principal: string }[] = []
  /** Every webhook the server sent, those that verify a URL included. */
  const sent: WebhookSendRequest[] = []
  const bridge = createEventsBridge({
    modes: ['webhook'],
    fetch: (request, authInfo) => mcpHandler.fetch(request, { authInfo }),
    webhookMasterSecret: 'a-master-secret-of-32-characters',
    principalOf: (authInfo) => authInfo?.clientId,
    notify: ({ id }, { principal }) => void notified.push({ id, principal }),
  })
  const send = bridge.createWebhookSender()
  const events = new EventsExtension({
    getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
    webhookTtlMs: 600_000,
    webhookSender(request) {
      sent.push(request)
      return send(request)
    },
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
    notified,
    sent,
    /** Delivers a webhook, as if the server had sent it. */
    send,
    /** Asks the server itself, as any user can, with no bridge in between. */
    askDirectlyAs: (user: string) =>
      createEventPipe({
        fetch: (request) => mcpHandler.fetch(request, { authInfo: authOf(user) }),
        onError: console.error,
      }),
    /** Creates a todo, and waits until every subscriber has it. */
    async create(title: string) {
      await created.emit({ data: { title } })
      await events.settled()
    },
  }
}
