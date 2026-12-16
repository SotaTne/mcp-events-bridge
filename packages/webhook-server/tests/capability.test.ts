import { describe, expect, it } from 'vitest'
import * as z from 'zod/v4'

import { EVENTS_EXTENSION_ID, EventsExtension } from '../src/index'
import { LEGACY, serve } from './harness'

function events(): EventsExtension {
  const extension = new EventsExtension()
  extension.registerEvent('tick', {
    inputSchema: z.object({}),
    payloadSchema: z.object({ n: z.number() }),
    check: () => ({ events: [], cursor: 'c0' }),
  })
  return extension
}

describe('capability', () => {
  it('advertises Events on server/discover', async () => {
    const { reply } = await serve(events()).rpc('server/discover')
    expect(reply.result?.capabilities).toMatchObject({ extensions: { [EVENTS_EXTENSION_ID]: {} } })
  })

  it('leaves Events out of a legacy initialize result', async () => {
    const { reply } = await serve(events()).rpc(
      'initialize',
      {
        protocolVersion: LEGACY,
        capabilities: {},
        clientInfo: { name: 'legacy', version: '1.0.0' },
      },
      { era: 'legacy' },
    )
    expect(reply.result?.protocolVersion).toBe(LEGACY)
    expect(reply.result?.capabilities).not.toHaveProperty('extensions')
  })

  it('keeps the other extensions in a legacy initialize result', async () => {
    const other = { id: 'example.com/other', setup: () => {} }
    const { reply } = await serve(events(), other).rpc(
      'initialize',
      {
        protocolVersion: LEGACY,
        capabilities: {},
        clientInfo: { name: 'legacy', version: '1.0.0' },
      },
      { era: 'legacy' },
    )
    expect(reply.result?.capabilities).toMatchObject({ extensions: { 'example.com/other': {} } })
    expect(reply.result?.capabilities).not.toHaveProperty(['extensions', EVENTS_EXTENSION_ID])
  })

  it('answers -32601 to a legacy events request', async () => {
    const { reply } = await serve(events()).rpc('events/list', {}, { era: 'legacy' })
    expect(reply.error?.code).toBe(-32_601)
  })
})
