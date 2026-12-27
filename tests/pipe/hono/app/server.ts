import { once } from 'node:events'
import { serve } from '@hono/node-server'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { Hono } from 'hono'
import { z } from 'zod/v4'
import { createEventPipe, type EventPipe } from '@mcp-events-polyfill/pipe'

export const target = { name: 'issue.created' }

interface TestServer {
  pipe: EventPipe
  emit(seq: number): Promise<void>
  close(): Promise<void>
}

export async function startServer(token = 'test', onUnsubscribe = () => {}): Promise<TestServer> {
  const events = new EventsExtension({
    getPrincipal: (ctx) => (ctx.http?.authInfo?.extra?.user === 'alice' ? 'alice' : null),
  })
  const source = events.registerEvent(target.name, {
    emitOnly: true,
    payloadSchema: z.object({ seq: z.number() }),
    match: (ctx) => ctx.principal === 'alice',
    onUnsubscribe,
  })
  const mcpHandler = createMcpHandler(
    () => new McpServer({ name: 'test', version: '1' }, { extensions: [events] }),
  )
  const app = new Hono()
  app.all('/mcp', async (c) => {
    if (c.req.header('Authorization') !== 'Bearer test') return c.body(null, 401)
    return mcpHandler.fetch(c.req.raw, {
      authInfo: { clientId: 'muse', token: 'test', scopes: [], extra: { user: 'alice' } },
    })
  })
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected TCP listener')
  const endpoint = `http://127.0.0.1:${address.port}/mcp`
  const pipe = createEventPipe({
    fetch(request) {
      const outbound = new Request(endpoint, request)
      outbound.headers.set('Authorization', `Bearer ${token}`)
      return fetch(outbound)
    },
    onError: console.error,
  })
  return {
    pipe,
    async emit(seq) {
      await source.emit({ data: { seq } })
    },
    async close() {
      const done = once(server, 'close')
      server.close()
      if ('closeAllConnections' in server) server.closeAllConnections()
      await done
    },
  }
}
