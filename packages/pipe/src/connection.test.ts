import { createWebhookReceiver } from './webhook'
import { Client } from '@modelcontextprotocol/client'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { afterEach, expect, it, vi } from 'vitest'
import { createConnections } from './connection'

const auth = { clientId: 'a', token: 'test', scopes: [] }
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
  const connections = createConnections(events, vi.fn())
  const a = connections.open(auth)
  const b = connections.open({ ...auth, clientId: 'b' })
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
  const connections = createConnections(new EventsExtension(), vi.fn())
  const closed = vi.spyOn(Client.prototype, 'close')
  const era = await connections.once(auth, async ({ client }) => {
    expect(closed).not.toHaveBeenCalled()
    return client.getProtocolEra()
  })
  expect(era).toBe('modern')
  expect(closed).toHaveBeenCalledOnce()
})

it.each(['connect', 'callback'])(
  'once closes on %s failure and preserves the error',
  async (stage) => {
    const connections = createConnections(new EventsExtension(), vi.fn())
    const closed = vi.spyOn(Client.prototype, 'close')
    const failure = new Error(stage)
    if (stage === 'connect') vi.spyOn(Client.prototype, 'connect').mockRejectedValueOnce(failure)
    const run = vi.fn(async () => {
      throw failure
    })
    await expect(connections.once(auth, run)).rejects.toBe(failure)
    expect(run).toHaveBeenCalledTimes(stage === 'connect' ? 0 : 1)
    expect(closed).toHaveBeenCalledOnce()
  },
)

it('クライアントの終了に失敗しても Webhook の受信経路を削除する', async () => {
  const webhook = createWebhookReceiver('https://example.org/hooks')
  const route = webhook.open()
  const remove = vi.spyOn(route, 'remove')
  vi.spyOn(webhook, 'open').mockReturnValueOnce(route)
  const connection = createConnections(new EventsExtension(), vi.fn()).open(auth, webhook)
  const error = new Error('close failed')
  vi.spyOn(connection.client, 'close').mockRejectedValueOnce(error)
  await expect(connection.close()).rejects.toBe(error)
  expect(remove).toHaveBeenCalledOnce()
})
