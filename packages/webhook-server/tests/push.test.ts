import { describe, expect, it } from 'vitest'
import * as z from 'zod/v4'

import { EventsExtension } from '../src/index'
import { serve } from './harness'

const P = z.object({ n: z.number() })

describe('push delivery is not offered', () => {
  it('leaves push out of events/list', async () => {
    const events = new EventsExtension()
    events.registerEvent('tick', {
      inputSchema: z.object({}),
      payloadSchema: P,
      check: () => ({ events: [], cursor: 'c0' }),
    })
    const { reply } = await serve(events).rpc('events/list')
    const listed = reply.result!.events as { name: string; delivery: string[] }[]
    expect(listed.map((event) => event.name)).toEqual(['tick'])
    expect(listed[0]!.delivery).toEqual(['poll'])
  })

  it('leaves out an event type that offers only push', async () => {
    const events = new EventsExtension()
    events.registerEvent('only-push', {
      inputSchema: z.object({}),
      payloadSchema: P,
      delivery: { poll: false },
      check: () => ({ events: [], cursor: 'c0' }),
    })
    events.registerEvent('tick', {
      inputSchema: z.object({}),
      payloadSchema: P,
      check: () => ({ events: [], cursor: 'c0' }),
    })
    const { reply } = await serve(events).rpc('events/list')
    const listed = reply.result!.events as { name: string }[]
    expect(listed.map((event) => event.name)).toEqual(['tick'])
  })

  it('refuses events/stream as an unsupported delivery mode', async () => {
    const events = new EventsExtension()
    events.registerEvent('tick', {
      inputSchema: z.object({}),
      payloadSchema: P,
      check: () => ({ events: [], cursor: 'c0' }),
    })
    const { reply } = await serve(events).rpc('events/stream', { name: 'tick', arguments: {} })
    expect(reply.result).toBeUndefined()
    expect(reply.error?.data).toMatchObject({ feature: 'deliveryMode', value: 'push' })
  })
})
