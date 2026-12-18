import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { expect, it, vi } from 'vitest'
import { z } from 'zod/v4'
import { createEventPipe } from '../src/index'

const auth = { clientId: 'a', token: 'test', scopes: [] }
const params = { name: 'todo.created', arguments: { project: '仕事' } }
function setup() {
  const ended = vi.fn()
  const events = new EventsExtension({
    getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
  })
  const todo = events.registerEvent(params.name, {
    emitOnly: true,
    inputSchema: z.object({ project: z.string().meta({ 'x-mcp-header': 'Project' }) }),
    payloadSchema: z.object({ seq: z.number() }),
    match: (ctx) => ctx.principal === 'a',
    onUnsubscribe: (ctx) => {
      ended(ctx.principal)
    },
  })
  return { pipe: createEventPipe(events, vi.fn()), todo, ended }
}

it('lists and polls through temporary clients with annotated arguments and replay', async () => {
  const { pipe, todo } = setup()
  expect((await pipe.list({}, auth)).events[0]?.name).toBe(params.name)
  const first = await pipe.poll({ ...params, cursor: null }, auth)
  expect(first.events).toEqual([])
  for (const seq of [1, 2]) await todo.emit({ data: { seq } })
  const page = await pipe.poll({ ...params, cursor: first.cursor, maxEvents: 1 }, auth)
  expect(page.events.map((e) => e.data)).toEqual([{ seq: 1 }])
  expect(page.hasMore).toBe(true)
  const next = await pipe.poll({ ...params, cursor: page.cursor }, auth)
  expect(next.events.map((e) => e.data)).toEqual([{ seq: 2 }])
})
it('closes push on early loop exit and explicit cancellation', async () => {
  const { pipe, todo, ended } = setup()
  const sub = await pipe.subscribe(params, auth)
  await todo.emit({ data: { seq: 3 } })
  for await (const event of sub) {
    expect(event.data).toEqual({ seq: 3 })
    break
  }
  await expect.poll(() => ended.mock.calls.length).toBe(1)
  const other = await pipe.subscribe(params, auth)
  await other.cancel()
  await expect.poll(() => ended.mock.calls.length).toBe(2)
})

it('isolates simultaneous poll leases and applies the authenticated match', async () => {
  const { pipe, todo } = setup()
  const users = [auth, { ...auth, clientId: 'b' }]
  const first = await Promise.all(users.map((user) => pipe.poll(params, user)))
  await todo.emit({ data: { seq: 1 } })
  const results = await Promise.all(
    users.map((user, i) => pipe.poll({ ...params, cursor: first[i]!.cursor }, user)),
  )
  expect(results.map((r) => r.events.map((e) => e.data))).toEqual([[{ seq: 1 }], []])
})

it('uses the updated header when the registry changes after listing', async () => {
  const { pipe, todo } = setup()
  await pipe.list({}, auth)
  todo.update({
    inputSchema: z.object({ project: z.string().meta({ 'x-mcp-header': 'Workspace' }) }),
  })
  const first = await pipe.poll(params, auth)
  await todo.emit({ data: { seq: 5 } })
  const next = await pipe.poll({ ...params, cursor: first.cursor }, auth)
  expect(next.events.map((e) => e.data)).toEqual([{ seq: 5 }])
})

it('rejects push for a poll-only event and leaves subsequent polls usable', async () => {
  const events = new EventsExtension()
  events.registerEvent('poll.only', {
    emitOnly: true,
    delivery: { push: false },
    payloadSchema: z.object({}),
  })
  const pipe = createEventPipe(events, vi.fn())
  const input = { name: 'poll.only' }
  await expect(pipe.subscribe(input, auth)).rejects.toMatchObject({
    name: 'NoCompatibleDeliveryModeError',
    offered: ['poll'],
  })
  expect((await pipe.poll(input, auth)).events).toEqual([])
})

it('delivers check events with the requested limit and caller identity', async () => {
  const events = new EventsExtension({
    getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
  })
  const check = vi.fn()
  events.registerEvent('inbox.changed', {
    payloadSchema: z.object({ owner: z.string() }),
    check(ctx) {
      check(ctx.principal, ctx.maxEvents)
      return { cursor: null, events: [{ eventId: 'e1', data: { owner: ctx.principal! } }] }
    },
  })
  const pipe = createEventPipe(events, vi.fn())
  const request = { name: 'inbox.changed', maxEvents: 3 }
  expect((await pipe.poll(request, auth)).events).toEqual([])
  const result = await pipe.poll(request, auth)
  expect(check).toHaveBeenCalledWith('a', 3)
  expect(result.events.map((e) => e.data)).toEqual([{ owner: 'a' }])
})
