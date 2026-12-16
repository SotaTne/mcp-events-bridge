import { EventsExtension } from '@mcp-events-bridge/webhook-server'
import { SdkError, SdkErrorCode } from '@modelcontextprotocol/client'
import { describe, expect, it } from 'vitest'
import * as z from 'zod/v4'

import { EventsClientExtension } from '../src/index'
import { connect } from './harness'

function server() {
  const extension = new EventsExtension({ getPrincipal: () => 'user-1' })
  extension.registerEvent('todo.created', {
    emitOnly: true,
    inputSchema: z.object({}),
    payloadSchema: z.object({ title: z.string() }),
  })
  return extension
}

describe('closing a 2.5 Client', () => {
  it('ends its subscriptions with ConnectionClosed', async () => {
    const events = new EventsClientExtension({ pollIntervalFloorMs: 10 })
    const client = await connect(server(), events)
    const subscription = await events.subscribe({ name: 'todo.created' })
    const next = subscription[Symbol.asyncIterator]().next()

    await client.close()
    const error: unknown = await next.catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(SdkError)
    expect((error as SdkError).code).toBe(SdkErrorCode.ConnectionClosed)
  })

  it("still runs the application's onclose", async () => {
    const events = new EventsClientExtension()
    const client = await connect(server(), events)
    let closed = 0
    client.onclose = () => closed++

    await client.close()
    expect(closed).toBe(1)
  })
})
