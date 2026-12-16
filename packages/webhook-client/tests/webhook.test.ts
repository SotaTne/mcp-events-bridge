import { EventsExtension } from '@mcp-events-bridge/webhook-server'
import { describe, expect, it } from 'vitest'
import * as z from 'zod/v4'

import { EventsClientExtension } from '../src/index'
import { connect, deliverTo, HOOK } from './harness'

describe('webhook delivery on a 2.5 Client', () => {
  it('subscribes by webhook and receives the events the server emits', async () => {
    const events = new EventsClientExtension({ webhook: { url: HOOK } })
    const server = new EventsExtension({
      webhookTtlMs: 60_000,
      getPrincipal: () => 'user-1',
      webhookSender: deliverTo(() => events),
    })
    const todo = server.registerEvent('todo.created', {
      emitOnly: true,
      inputSchema: z.object({}),
      payloadSchema: z.object({ title: z.string() }),
    })
    const client = await connect(server, events)

    expect(events.supported).toBe(true)
    const subscription = await events.subscribe<{ title: string }>({ name: 'todo.created' })
    expect(subscription.deliveryMode).toBe('webhook')

    await todo.emit({ data: { title: 'buy milk' } })
    const iterator = subscription[Symbol.asyncIterator]()
    const { value } = await iterator.next()
    expect(value).toMatchObject({ name: 'todo.created', data: { title: 'buy milk' } })

    await subscription.cancel()
    await client.close()
  })
})
