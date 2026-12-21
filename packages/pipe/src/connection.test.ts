import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { Client } from '@modelcontextprotocol/client'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { afterEach, expect, it, vi } from 'vitest'
import { withConnection } from './connection'
import { connectThrough } from './fetch-connection'

const auth = { clientId: 'a', token: 'test', scopes: [] }
function testConnect() {
  const handler = createMcpHandler(() => new McpServer({ name: 'test', version: '1' }))
  return connectThrough((request) => handler.fetch(request), vi.fn())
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
    connectThrough((request) => handler.fetch(request, { authInfo }), vi.fn())()
  const [a, b] = await Promise.all([connect(auth), connect({ ...auth, clientId: 'b' })])
  try {
    await b.events.list()
    await b.close()
    await a.events.list()
    expect(seen).toEqual(['b', 'a'])
  } finally {
    await Promise.all([a.close(), b.close()])
  }
})

it('closes the client once however often close is called', async () => {
  const closed = vi.spyOn(Client.prototype, 'close')
  const connection = await testConnect()()
  await Promise.all([connection.close(), connection.close()])
  expect(closed).toHaveBeenCalledOnce()
})

it('does not create a client when already aborted', async () => {
  const connected = vi.spyOn(Client.prototype, 'connect')
  const signal = AbortSignal.abort()
  await expect(testConnect()(signal)).rejects.toBe(signal.reason)
  expect(connected).not.toHaveBeenCalled()
})

it('closes and rejects when aborted while connecting', async () => {
  const abort = new AbortController()
  const closed = vi.spyOn(Client.prototype, 'close')
  vi.spyOn(Client.prototype, 'connect').mockImplementationOnce(async () => abort.abort())
  await expect(testConnect()(abort.signal)).rejects.toBe(abort.signal.reason)
  expect(closed).toHaveBeenCalledOnce()
})

it('run returns the callback result and closes the connected client', async () => {
  const closed = vi.spyOn(Client.prototype, 'close')
  const era = await withConnection(testConnect(), async ({ client }) => {
    expect(closed).not.toHaveBeenCalled()
    return client.getProtocolEra()
  })
  expect(era).toBe('modern')
  expect(closed).toHaveBeenCalledOnce()
})

it.each(['connect', 'callback'])(
  'run closes on %s failure and preserves the error',
  async (stage) => {
    const closed = vi.spyOn(Client.prototype, 'close')
    const failure = new Error(stage)
    if (stage === 'connect') vi.spyOn(Client.prototype, 'connect').mockRejectedValueOnce(failure)
    const run = vi.fn(async () => {
      throw failure
    })
    await expect(withConnection(testConnect(), run)).rejects.toBe(failure)
    expect(run).toHaveBeenCalledTimes(stage === 'connect' ? 0 : 1)
    expect(closed).toHaveBeenCalledOnce()
  },
)
