import { createBridge, type EventRef } from '@mcp-events-bridge/core'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { expect, it, vi } from 'vitest'
import { z } from 'zod/v4'
import { createEventPipe, createWebhookReceiver } from '../src/index'

const auth = { clientId: 'a', token: 'test', scopes: [] }
const params = { name: 'todo.created' }
function setup() {
  const webhook = createWebhookReceiver('https://example.org/hooks')
  const posts: Request[] = []
  const events = new EventsExtension({
    getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
    webhookTtlMs: 60000,
    webhookRetryDelaysMs: [],
    webhookSender: async ({ url, headers, body }) => {
      const request = new Request(url, { method: 'POST', headers, body })
      posts.push(request.clone())
      const response = await webhook.handle(request)
      return { status: response.status, body: await response.text() }
    },
  })
  const todo = events.registerEvent(params.name, {
    emitOnly: true,
    payloadSchema: z.object({ seq: z.number() }),
    match: (ctx) => ctx.principal === 'a',
  })
  const onError = vi.fn()
  const bridge = createBridge({ toolName: 'events_fetch' })
  const pipe = createEventPipe(events, onError)
  return { webhook, posts, pipe, bridge, onError, todo }
}

it.each(['push', 'webhook'])('publishes a fetchable reference via %s', async (mode) => {
  const { webhook, posts, pipe, bridge, onError, todo } = setup()
  const onPublish = vi.fn(async (ref: EventRef) => {
    expect(await bridge.fetch(ref.id)).toMatchObject({ name: params.name, data: { seq: 1 } })
  })
  const sub = await pipe.subscribeForFetch(params, auth, {
    bridge,
    onPublish,
    webhook: mode === 'webhook' ? webhook : undefined,
  })
  try {
    await todo.emit({ data: { seq: 1 } })
    await vi.waitFor(() => expect(onPublish).toHaveBeenCalledOnce())
    expect(onPublish.mock.calls[0]?.[0]).toEqual({
      name: params.name,
      tool: 'events_fetch',
      id: expect.any(String),
    })
    if (mode === 'webhook') {
      expect(posts.length).toBeGreaterThanOrEqual(2)
      const post = posts.at(-1)!
      const forged = new Request(post.url, { method: 'POST', headers: post.headers, body: '{}' })
      expect((await webhook.handle(forged)).status).toBe(401)
      expect((await webhook.handle(post.clone())).ok).toBe(true)
    } else expect(posts).toHaveLength(0)
  } finally {
    await sub.cancel()
    await sub.done
  }
  expect(onPublish).toHaveBeenCalledOnce()
  expect(onError).not.toHaveBeenCalled()
  if (mode === 'webhook') expect((await webhook.handle(posts[0]!)).status).toBe(404)
})

it('keeps stored events on notification failure and skips failed writes without retrying', async () => {
  const { pipe, bridge, onError, todo } = setup()
  const publish = vi.spyOn(bridge, 'publish').mockRejectedValueOnce(new Error('write'))
  const onPublish = vi.fn(async (_ref: EventRef) => {}).mockRejectedValueOnce(new Error('notify'))
  const sub = await pipe.subscribeForFetch(params, auth, { bridge, onPublish })
  try {
    for (const seq of [1, 2, 3]) await todo.emit({ data: { seq } })
    await vi.waitFor(() => expect(onPublish).toHaveBeenCalledTimes(2))
    expect(await bridge.fetch(onPublish.mock.calls[0]![0].id)).toMatchObject({ data: { seq: 2 } })
    expect(await bridge.fetch(onPublish.mock.calls[1]![0].id)).toMatchObject({ data: { seq: 3 } })
    expect(publish).toHaveBeenCalledTimes(3)
    expect(onError.mock.calls.map(([e]) => e.message)).toEqual(['write', 'notify'])
  } finally {
    await sub.cancel()
    await sub.done
  }
})

it('isolates concurrent webhook routes and removes only the cancelled route', async () => {
  const { pipe, webhook, posts, bridge, todo } = setup()
  const first = vi.fn(),
    second = vi.fn()
  const a = await pipe.subscribeForFetch(params, auth, { webhook, bridge, onPublish: first })
  const challengeA = posts[0]!
  const b = await pipe.subscribeForFetch(
    params,
    { ...auth, clientId: 'b' },
    { webhook, bridge, onPublish: second },
  )
  const challengeB = posts.at(-1)!
  try {
    expect(challengeA.url).not.toBe(challengeB.url)
    const wrongRoute = new Request(challengeB.url, {
      method: 'POST',
      headers: challengeA.headers,
      body: await challengeA.clone().text(),
    })
    expect((await webhook.handle(wrongRoute)).status).toBe(401)
    await todo.emit({ data: { seq: 1 } })
    await vi.waitFor(() => expect(first).toHaveBeenCalledOnce())
    await a.cancel()
    expect((await webhook.handle(challengeA)).status).toBe(404)
    expect((await webhook.handle(new Request(challengeB.url))).status).toBe(405)
  } finally {
    await Promise.all([a.cancel(), b.cancel()])
    await Promise.all([a.done, b.done])
  }
  expect(second).not.toHaveBeenCalled()
})

it('does not notify after cancellation during a write', async () => {
  const { pipe, bridge, todo } = setup()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const publish = bridge.publish
  const write = vi.spyOn(bridge, 'publish').mockImplementation(async (event) => {
    await gate
    return publish(event)
  })
  const onPublish = vi.fn()
  const sub = await pipe.subscribeForFetch(params, auth, { bridge, onPublish })
  await todo.emit({ data: { seq: 1 } })
  await vi.waitFor(() => expect(write).toHaveBeenCalledOnce())
  await sub.cancel()
  release()
  await sub.done
  expect(onPublish).not.toHaveBeenCalled()
})
