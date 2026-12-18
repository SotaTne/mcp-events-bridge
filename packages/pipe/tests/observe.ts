import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { afterEach, vi } from 'vitest'
import { z } from 'zod/v4'
import { createEventPipe } from '../src/index'

export const auth = { clientId: 'caller', token: 'test', scopes: [] }
export const params = { name: 'tagged', arguments: { key: '仕事' } }
afterEach(() => {
  vi.restoreAllMocks()
})
export function observe() {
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
