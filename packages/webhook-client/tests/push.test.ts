import { describe, expect, it } from 'vitest'
import { EventsExtension } from 'sdk-server-preview/ext/events'
import * as z from 'zod/v4'

import { EventsClientExtension, NoCompatibleDeliveryModeError } from '../src/index'
import { connect } from './harness'

// The official server extension offers push, as a 2.6 server does.
function pushingServer() {
  const server = new EventsExtension({ getPrincipal: () => 'user-1', defaultNextPollMs: 10 })
  const both = server.registerEvent('todo.created', {
    emitOnly: true,
    inputSchema: z.object({}),
    payloadSchema: z.object({ title: z.string() }),
  })
  server.registerEvent('todo.watched', {
    emitOnly: true,
    delivery: { poll: false },
    inputSchema: z.object({}),
    payloadSchema: z.object({ title: z.string() }),
  })
  return { server, both }
}

describe('push delivery on a 2.5 Client', () => {
  it('is left out of the listed delivery modes, and push-only event types are left out', async () => {
    const { server } = pushingServer()
    const events = new EventsClientExtension()
    const client = await connect(server as never, events)

    const { events: listed } = await events.list()
    expect(listed.map((descriptor) => [descriptor.name, descriptor.delivery])).toEqual([
      ['todo.created', ['poll']],
    ])
    await client.close()
  })

  it('is not selected: a subscription to an event type offering push and poll polls', async () => {
    const { server, both } = pushingServer()
    const events = new EventsClientExtension({ pollIntervalFloorMs: 10 })
    const client = await connect(server as never, events)
    const errors: Error[] = []
    client.onerror = (error) => errors.push(error)

    const subscription = await events.subscribe<{ title: string }>({ name: 'todo.created' })
    expect(subscription.deliveryMode).toBe('poll')
    // Not a push stream that failed and fell back to poll.
    expect(errors).toEqual([])
    await both.emit({ data: { title: 'buy milk' } })
    const { value } = await subscription[Symbol.asyncIterator]().next()
    expect(value).toMatchObject({ data: { title: 'buy milk' } })

    await subscription.cancel()
    await client.close()
  })

  it('is refused when asked for, and so is a push-only event type', async () => {
    const { server } = pushingServer()
    const events = new EventsClientExtension()
    const client = await connect(server as never, events)

    await expect(events.subscribe({ name: 'todo.created', delivery: 'push' })).rejects.toThrow(
      NoCompatibleDeliveryModeError,
    )
    await expect(events.subscribe({ name: 'todo.watched' })).rejects.toThrow(/not found/i)
    await client.close()
  })
})
