import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod/v4'
import { createEventPipe } from '../src/index'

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
  return { pipe: createEventPipe(events, vi.fn()), methods, close, network }
}

it('runs one local discovery and list for check, with no poll or stream', async () => {
  const { pipe, methods, close, network } = observe()
  expect(await pipe.check(auth)).toEqual({ protocolEra: 'modern', eventCount: 2 })
  expect(methods()).toEqual(['server/discover', 'events/list'])
  expect(close).toHaveBeenCalledOnce()
  expect(network).not.toHaveBeenCalled()
})

it('reports a failed diagnostic and still closes the temporary client', async () => {
  const { pipe, close } = observe()
  const failure = new Error('list unavailable')
  vi.spyOn(EventsClientExtension.prototype, 'list').mockRejectedValueOnce(failure)
  await expect(pipe.check(auth)).rejects.toBe(failure)
  expect(close).toHaveBeenCalledOnce()
})

it('does not fetch descriptors for plain poll or retry unrelated failures', async () => {
  const { pipe, methods, close } = observe()
  await pipe.poll({ name: 'plain' }, auth)
  await expect(pipe.poll({ name: 'missing' }, auth)).rejects.toThrow()
  expect(methods()).toEqual(['server/discover', 'events/poll', 'server/discover', 'events/poll'])
  expect(close).toHaveBeenCalledTimes(2)
})

it('learns the missing declaration once and rebuilds headers from the next caller', async () => {
  const { pipe, methods } = observe()
  await pipe.poll(params, auth)
  await pipe.poll({ name: 'tagged', arguments: { key: 'new' } }, { ...auth, clientId: 'other' })
  expect(methods()).toEqual([
    'server/discover',
    'events/poll',
    'events/list',
    'events/poll',
    'server/discover',
    'events/poll',
  ])
})

it('uses an earlier list to avoid even the first header mismatch', async () => {
  const { pipe, methods } = observe()
  await pipe.list({}, auth)
  await pipe.poll(params, auth)
  expect(methods()).toEqual(['server/discover', 'events/list', 'server/discover', 'events/poll'])
})

it('never opens a transport for a pre-aborted subscription', async () => {
  const { pipe, methods, close } = observe()
  await expect(pipe.subscribe(params, auth, AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(methods()).toEqual([])
  expect(close).not.toHaveBeenCalled()
})

it('uses only the push stream and releases the client on cancel', async () => {
  const { pipe, methods, close, network } = observe()
  const stream = await pipe.subscribe(params, auth)
  try {
    expect(methods()).toEqual(['server/discover', 'events/list', 'events/stream'])
    expect(close).not.toHaveBeenCalled()
    expect(network).not.toHaveBeenCalled()
  } finally {
    await stream.cancel()
  }
  expect(close).toHaveBeenCalledOnce()
})
