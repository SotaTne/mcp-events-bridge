import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { createEventsBridge, registerEventsTools } from '@mcp-events-polyfill/tools'
import { z } from 'zod/v4'
import { connectAgent } from './server'

const principalOf = (authInfo: AuthInfo | undefined) => authInfo?.clientId

/** A server, a push bridge to it, and a record of whom it notified. */
export function createPushApp() {
  const events = new EventsExtension({
    getPrincipal: (ctx) => principalOf(ctx.http?.authInfo) ?? null,
  })
  const open = new Set<string>()
  const todo = events.registerEvent('todo.created', {
    emitOnly: true,
    inputSchema: z.object({ project: z.string() }),
    payloadSchema: z.object({ owner: z.string(), title: z.string() }),
    match: (ctx, event) => ctx.principal === event.data.owner,
    onSubscribe: ({ subscriptionId }) => void open.add(subscriptionId),
    onUnsubscribe: ({ subscriptionId }) => void open.delete(subscriptionId),
  })
  const mcpHandler = createMcpHandler(() => {
    const server = new McpServer({ name: 'todo', version: '1' }, { extensions: [events] })
    registerEventsTools(server, bridge)
    return server
  })

  const notified: { id: string; principal: string }[] = []
  const bridge = createEventsBridge({
    modes: ['push'],
    fetch: (request, authInfo) => mcpHandler.fetch(request, { authInfo }),
    principalOf,
    notify: (ref, { principal }) => void notified.push({ id: ref.id, principal }),
  })

  return {
    bridge,
    connectAgent: (user: string) => connectAgent(mcpHandler, user),
    notified,
    /** The subscriptions open on the server. */
    open,
    emit: (owner: string, title: string) => todo.emit({ data: { owner, title } }),
  }
}
