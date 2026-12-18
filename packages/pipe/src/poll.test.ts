import { Client, ProtocolError } from '@modelcontextprotocol/client'
import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { expect, it, vi } from 'vitest'
import { createPoll } from './poll'

it('propagates a header mismatch without listing or polling again', async () => {
  const client = new Client({ name: 'test', version: '1' })
  const receiver = new EventsClientExtension()
  const failure = new ProtocolError(-32020, 'header mismatch')
  const request = vi.spyOn(client, 'request').mockRejectedValue(failure)
  const list = vi.spyOn(receiver, 'list').mockResolvedValue({ events: [] })
  const poll = createPoll({
    once: (_, run) => run({ client, receiver, connect: async () => {}, close: async () => {} }),
  })
  await expect(poll({ name: 'event' }, { clientId: 'a', token: 'test', scopes: [] })).rejects.toBe(
    failure,
  )
  expect(list).toHaveBeenCalledOnce()
  expect(request).toHaveBeenCalledOnce()
})

it('stops before polling when the current list is unavailable', async () => {
  const client = new Client({ name: 'test', version: '1' })
  const receiver = new EventsClientExtension()
  const failure = new Error('list unavailable')
  vi.spyOn(receiver, 'list').mockRejectedValueOnce(failure)
  const request = vi.spyOn(client, 'request')
  const poll = createPoll({
    once: (_, run) => run({ client, receiver, connect: async () => {}, close: async () => {} }),
  })
  await expect(poll({ name: 'event' }, { clientId: 'a', token: 'test', scopes: [] })).rejects.toBe(
    failure,
  )
  expect(request).not.toHaveBeenCalled()
})
