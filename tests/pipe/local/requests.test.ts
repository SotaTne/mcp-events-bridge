import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod/v4'
import { localFactory } from './fixture'

const auth = { clientId: 'caller', token: 'test', scopes: [] }
const params = { name: 'tagged', arguments: { key: '仕事' } }
afterEach(() => {
  vi.restoreAllMocks()
})
function observe() {
  const events = new EventsExtension({ getPrincipal: (c) => c.http?.authInfo?.clientId ?? null })
  const base = { emitOnly: true as const, payloadSchema: z.object({}) }
  events.registerEvent('plain', { ...base, inputSchema: z.object({}) })
  events.registerEvent('tagged', {
    ...base,
    inputSchema: z.object({ key: z.string().meta({ 'x-mcp-header': 'Tag' }) }),
  })
  const send = vi.spyOn(StreamableHTTPClientTransport.prototype, 'send')
  const close = vi.spyOn(Client.prototype, 'close')
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected network'))
  const methods = () =>
    send.mock.calls
      .flatMap(([msg]) => (Array.isArray(msg) ? msg : [msg]))
      .flatMap((msg) => ('method' in msg ? [msg.method] : []))
  const createPipe = localFactory(events)
  return { createPipe, pipe: createPipe(auth), methods, close, network }
}

it('runs one local discovery and list for check, with no poll or stream', async () => {
  const { pipe, methods, close, network } = observe()
  expect(await pipe.check()).toEqual({ protocolEra: 'modern', eventCount: 2 })
  expect(methods()).toEqual(['server/discover', 'events/list'])
  expect(close).toHaveBeenCalledOnce()
  expect(network).not.toHaveBeenCalled()
})

it('reports a failed diagnostic and still closes the temporary client', async () => {
  const { pipe, close } = observe()
  const failure = new Error('list unavailable')
  vi.spyOn(EventsClientExtension.prototype, 'list').mockRejectedValueOnce(failure)
  await expect(pipe.check()).rejects.toBe(failure)
  expect(close).toHaveBeenCalledOnce()
})

const pollRequests = ['server/discover', 'events/list', 'events/poll']

it('lists on the same connection before plain poll and does not retry failures', async () => {
  const { pipe, methods, close } = observe()
  await pipe.poll({ name: 'plain' })
  await expect(pipe.poll({ name: 'missing' })).rejects.toThrow()
  expect(methods()).toEqual([...pollRequests, ...pollRequests])
  expect(close).toHaveBeenCalledTimes(2)
})

it('lists afresh for every caller and sends annotated arguments on the first attempt', async () => {
  const { pipe, createPipe, methods } = observe()
  await pipe.poll(params)
  await createPipe({ ...auth, clientId: 'other' }).poll({
    name: 'tagged',
    arguments: { key: 'new' },
  })
  expect(methods()).toEqual([...pollRequests, ...pollRequests])
})

it.each(['list', 'check'] as const)(
  'does not reuse declarations from a prior %s',
  async (operation) => {
    const { pipe, methods } = observe()
    if (operation === 'list') await pipe.list({})
    else await pipe.check()
    await pipe.poll(params)
    expect(methods()).toEqual(['server/discover', 'events/list', ...pollRequests])
  },
)

it('never opens a transport for a pre-aborted subscription', async () => {
  const { pipe, methods, close } = observe()
  await expect(pipe.subscribe(params, AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(methods()).toEqual([])
  expect(close).not.toHaveBeenCalled()
})

it('uses only the push stream and releases the client on cancel', async () => {
  const { pipe, methods, close, network } = observe()
  const stream = await pipe.subscribe(params)
  try {
    expect(methods()).toEqual(['server/discover', 'events/list', 'events/stream'])
    expect(close).not.toHaveBeenCalled()
    expect(network).not.toHaveBeenCalled()
  } finally {
    await stream.cancel()
  }
  expect(close).toHaveBeenCalledOnce()
})
