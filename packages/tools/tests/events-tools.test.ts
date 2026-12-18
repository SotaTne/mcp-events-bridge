import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { McpServer, createMcpHandler, type ServerContext } from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { z } from 'zod/v4'
import { expect, it, vi } from 'vitest'
import { createEventsBridge, registerEventsTools } from '../src/index'

const info = { name: 'test', version: '1' }
const target = { name: 'todo.created', arguments: {} }

function setup(mode?: 'poll' | 'subscribe') {
  const getPrincipal = (ctx: ServerContext) => ctx.http?.authInfo?.clientId ?? null
  const events = new EventsExtension({ getPrincipal })
  const onPublish = vi.fn(),
    onError = vi.fn(),
    ended = vi.fn()
  const todo = events.registerEvent(target.name, {
    emitOnly: true,
    inputSchema: z.object({}),
    payloadSchema: z.object({ owner: z.string() }),
    match: (ctx, e) => ctx.principal === e.data.owner,
    transform: (_, e) => ({ data: { owner: e.data.owner + '!' } }),
    onUnsubscribe: (ctx) => {
      ended(ctx.principal)
    },
  })
  const bridge = createEventsBridge(
    mode === 'poll'
      ? { events, getPrincipal, onError, modes: ['poll'] }
      : { events, getPrincipal, onPublish, onError, modes: mode ? ['subscribe'] : undefined },
  )
  const handler = createMcpHandler(() => {
    const server = new McpServer(info, { extensions: [events] })
    registerEventsTools(server, bridge)
    return server
  })
  async function call(
    clientId: string,
    name: string,
    args: Record<string, unknown> = target,
    expiresAt?: number,
  ) {
    const client = new Client(info, { versionNegotiation: { mode: 'legacy' } })
    const authInfo = { clientId, token: 'test', scopes: [], expiresAt }
    await client.connect(
      new StreamableHTTPClientTransport(new URL('https://local.invalid/mcp'), {
        fetch: (input, init) => handler.fetch(new Request(input, init), { authInfo }),
      }),
    )
    try {
      return await client.callTool({ name, arguments: args })
    } finally {
      await client.close()
    }
  }
  return { call, bridge, todo, onPublish, onError, ended }
}

it('keeps push subscriptions after disconnect and scopes delivery, fetch and cancellation', async ({
  onTestFinished,
}) => {
  const { call, bridge, todo, onPublish, onError, ended } = setup()
  onTestFinished(() => bridge.close())
  expect((await call('a', 'events_list', {})).structuredContent).toMatchObject({
    events: [{ name: target.name, delivery: ['poll', 'push'] }],
  })
  const [first, second, b] = await Promise.all(
    ['a', 'a', 'b'].map((u) => call(u, 'events_subscribe')),
  )
  expect(first?.structuredContent).toMatchObject({ status: 'active' })
  expect(second?.structuredContent).toEqual(first?.structuredContent)
  expect(b?.structuredContent).toMatchObject({ status: 'active' })
  await call('b', 'events_unsubscribe')
  await expect.poll(() => ended.mock.calls).toEqual([['b']])
  await todo.emit({ data: { owner: 'a' } })
  await expect.poll(() => onPublish.mock.calls.length).toBe(1)
  const [ref, context] = onPublish.mock.calls[0]!
  expect(context).toEqual({ principal: 'a' })
  expect((await call('b', 'events_fetch', { id: ref.id })).isError).toBe(true)
  expect((await call('a', 'events_fetch', { id: ref.id })).structuredContent).toMatchObject({
    data: { owner: 'a!' },
  })
  await bridge.close()
  await expect.poll(() => ended.mock.calls.length).toBe(2)
  expect(onError).not.toHaveBeenCalled()
})

it('rejects missing principals and expired credentials and stops on expiry', async ({
  onTestFinished,
}) => {
  const { call, bridge, ended } = setup()
  onTestFinished(() => bridge.close())
  expect((await call('', 'events_subscribe')).isError).toBe(true)
  expect((await call('a', 'events_subscribe', target, 1)).isError).toBe(true)
  expect(
    (await call('b', 'events_subscribe', target, Date.now() / 1000 + 0.5)).structuredContent,
  ).toMatchObject({ status: 'active' })
  await expect.poll(() => ended.mock.calls, { timeout: 2500 }).toEqual([['b']])
})

it('keeps the saved event and continues after a notification failure', async ({
  onTestFinished,
}) => {
  const { call, bridge, todo, onPublish, onError } = setup()
  onTestFinished(() => bridge.close())
  const failure = new Error('notification unavailable')
  onPublish.mockRejectedValueOnce(failure)
  await call('a', 'events_subscribe')
  await todo.emit({ data: { owner: 'a' } })
  await expect.poll(() => onError.mock.calls).toEqual([[failure]])
  const ref = onPublish.mock.calls[0]![0]
  expect((await call('a', 'events_fetch', { id: ref.id })).structuredContent).toMatchObject({
    id: ref.id,
  })
  await todo.emit({ data: { owner: 'a' } })
  await expect.poll(() => onPublish.mock.calls.length).toBe(2)
})

it('passes poll cursors across requests without notifications or a bridge store', async ({
  onTestFinished,
}) => {
  const { call, bridge, todo, onError, onPublish } = setup('poll')
  onTestFinished(() => bridge.close())
  expect((await call('a', 'events_list', {})).structuredContent).toMatchObject({
    events: [{ delivery: ['poll'] }],
  })
  const first = await call('a', 'events_poll', { ...target, cursor: null })
  expect(first.structuredContent).toMatchObject({ events: [], cursor: expect.any(String) })
  await todo.emit({ data: { owner: 'a' } })
  const next = await call('a', 'events_poll', {
    ...target,
    cursor: z.object({ cursor: z.string() }).parse(first.structuredContent).cursor,
    maxEvents: 1,
  })
  expect(next.structuredContent).toMatchObject({ events: [{ data: { owner: 'a!' } }] })
  expect(onError).not.toHaveBeenCalled()
  expect(onPublish).not.toHaveBeenCalled()
  await expect(call('a', 'events_subscribe')).rejects.toThrow('not found')
})
it('allows subscribe-only registrations', async ({ onTestFinished }) => {
  const { call, bridge } = setup('subscribe')
  onTestFinished(() => bridge.close())
  expect((await call('a', 'events_list', {})).structuredContent).toMatchObject({
    events: [{ delivery: ['push'] }],
  })
  await expect(call('a', 'events_poll')).rejects.toThrow('not found')
})
