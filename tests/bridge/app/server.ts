import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import {
  createMcpHandler,
  McpServer,
  type AuthInfo,
  type McpHttpHandler,
} from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { createEventsBridge, registerEventsTools } from '@mcp-events-polyfill/tools'
import { z } from 'zod/v4'

export const authOf = (user: string): AuthInfo => ({ clientId: user, token: 'test', scopes: [] })

/** An agent that knows nothing of Events. It can only list and call tools. */
export async function connectAgent(mcpHandler: Pick<McpHttpHandler, 'fetch'>, user: string) {
  const client = new Client({ name: 'agent', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL('https://todo.example/mcp'), {
      fetch: (url, init) => mcpHandler.fetch(new Request(url, init), { authInfo: authOf(user) }),
    }),
  )
  return client
}

/** A server that offers events and the bridge's tools for them, side by side. */
export function createToolsApp() {
  const events = new EventsExtension({
    getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
  })
  const todo = events.registerEvent('todo.created', {
    emitOnly: true,
    inputSchema: z.object({ project: z.string().meta({ 'x-mcp-header': 'Project' }) }),
    payloadSchema: z.object({ owner: z.string(), title: z.string() }),
    match: (ctx, event) => ctx.principal === event.data.owner,
  })
  events.registerEvent('push.only', {
    emitOnly: true,
    delivery: { poll: false },
    payloadSchema: z.object({}),
  })

  const mcpHandler = createMcpHandler(() => {
    const server = new McpServer({ name: 'todo', version: '1' }, { extensions: [events] })
    registerEventsTools(server, bridge)
    return server
  })
  const bridge = createEventsBridge({
    modes: ['poll'],
    fetch: (request, authInfo) => mcpHandler.fetch(request, { authInfo }),
  })

  return { bridge, todo, connectAgent: (user: string) => connectAgent(mcpHandler, user) }
}
