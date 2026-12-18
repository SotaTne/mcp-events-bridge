import { Client, ProtocolError } from '@modelcontextprotocol/client'
import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { expect, it, vi } from 'vitest'
import { createPolling } from './poll'

it('does not repeat a rejected request when refreshing cannot change the headers', async () => {
  const client = new Client({ name: 'test', version: '1' })
  const receiver = new EventsClientExtension()
  const failure = new ProtocolError(-32020, 'header mismatch')
  const request = vi.spyOn(client, 'request').mockRejectedValue(failure)
  const list = vi.spyOn(receiver, 'list').mockResolvedValue({ events: [] })
  const { poll } = createPolling({
    open: vi.fn(),
    once: (_, run) => run({ client, receiver, connect: async () => {}, close: async () => {} }),
  })
  await expect(poll({ name: 'event' }, { clientId: 'a', token: 'test', scopes: [] })).rejects.toBe(
    failure,
  )
  expect(list).toHaveBeenCalledOnce()
  expect(request).toHaveBeenCalledOnce()
})
