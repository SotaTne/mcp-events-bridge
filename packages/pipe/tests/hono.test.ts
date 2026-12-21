/// <reference types="node" />
import { once } from 'node:events'
import { serve } from '@hono/node-server'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { Hono } from 'hono'
import { expect, it, vi } from 'vitest'
import { z } from 'zod/v4'
import { createEventPipe } from '../src/index'

it('Node 上の Hono に HTTP で接続し、認証・一覧・poll・push・解除を検証する', async () => {
  const events = new EventsExtension({
    getPrincipal: (ctx) => (ctx.http?.authInfo?.extra?.user === 'alice' ? 'alice' : null),
  })
  const closed = vi.fn()
  const target = { name: 'issue.created' }
  const source = events.registerEvent(target.name, {
    emitOnly: true,
    payloadSchema: z.object({ seq: z.number() }),
    match: (ctx) => ctx.principal === 'alice',
    onUnsubscribe: () => {
      closed()
    },
  })
  const handler = createMcpHandler(
    () => new McpServer({ name: 'test', version: '1' }, { extensions: [events] }),
  )
  const app = new Hono()
  app.all('/mcp', async (c) => {
    if (c.req.header('Authorization') !== 'Bearer test') return c.body(null, 401)
    return handler.fetch(c.req.raw, {
      authInfo: { clientId: 'muse', token: 'test', scopes: [], extra: { user: 'alice' } },
    })
  })
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Expected TCP listener')
    const endpoint = `http://127.0.0.1:${address.port}/mcp`
    const pipe = createEventPipe({
      fetch(request) {
        const outbound = new Request(endpoint, request)
        outbound.headers.set('Authorization', 'Bearer test')
        return fetch(outbound)
      },
      onError: console.error,
    })
    expect((await pipe.list({})).events.map((e) => e.name)).toEqual([target.name])
    const page = await pipe.poll(target)
    const stream = await pipe.push(target)
    try {
      await source.emit({ data: { seq: 1 } })
      const next = await stream[Symbol.asyncIterator]().next()
      expect(next.value?.data).toEqual({ seq: 1 })
      expect(
        (await pipe.poll({ ...target, cursor: page.cursor })).events.map((e) => e.data),
      ).toEqual([{ seq: 1 }])
    } finally {
      await stream.cancel()
    }
    await vi.waitFor(() => expect(closed).toHaveBeenCalled())
  } finally {
    const done = once(server, 'close')
    server.close()
    if ('closeAllConnections' in server) server.closeAllConnections()
    await done
  }
})
