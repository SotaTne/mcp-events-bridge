import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { Client } from '@modelcontextprotocol/client'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { afterEach, expect, it, vi } from 'vitest'
import { createConnections } from './connection'

const auth = { clientId: 'a', token: 'test', scopes: [] }
function testConnections() {
  const handler = createMcpHandler(() => new McpServer({ name: 'test', version: '1' }))
  return createConnections((request) => handler.fetch(request), vi.fn())
}
afterEach(() => {
  vi.restoreAllMocks()
})

it('keeps concurrent connections and their authenticated callers independent', async () => {
  const seen: string[] = []
  const events = new EventsExtension({
    // SDK 2.6 resolves the caller on list when computing webhook availability.
    webhookTtlMs: 60000,
    webhookSender: async () => ({ status: 204, body: '' }),
    getPrincipal(ctx) {
      const id = ctx.http?.authInfo?.clientId
      if (id) seen.push(id)
      return id ?? null
    },
  })
  const handler = createMcpHandler(
    () => new McpServer({ name: 'test', version: '1' }, { extensions: [events] }),
  )
  const connect = (authInfo: typeof auth) =>
    createConnections((request) => handler.fetch(request, { authInfo }), vi.fn()).open()
  const a = connect(auth)
  const b = connect({ ...auth, clientId: 'b' })
  try {
    await Promise.all([a.connect(), b.connect()])
    await b.receiver.list()
    await b.close()
    await a.receiver.list()
    expect(seen).toEqual(['b', 'a'])
  } finally {
    await Promise.all([a.close(), b.close()])
  }
})

it('once returns the callback result and closes the connected client', async () => {
  const connections = testConnections()
  const closed = vi.spyOn(Client.prototype, 'close')
  const era = await connections.once(async ({ client }) => {
    expect(closed).not.toHaveBeenCalled()
    return client.getProtocolEra()
  })
  expect(era).toBe('modern')
  expect(closed).toHaveBeenCalledOnce()
})

it.each(['connect', 'callback'])(
  'once closes on %s failure and preserves the error',
  async (stage) => {
    const connections = testConnections()
    const closed = vi.spyOn(Client.prototype, 'close')
    const failure = new Error(stage)
    if (stage === 'connect') vi.spyOn(Client.prototype, 'connect').mockRejectedValueOnce(failure)
    const run = vi.fn(async () => {
      throw failure
    })
    await expect(connections.once(run)).rejects.toBe(failure)
    expect(run).toHaveBeenCalledTimes(stage === 'connect' ? 0 : 1)
    expect(closed).toHaveBeenCalledOnce()
  },
)
