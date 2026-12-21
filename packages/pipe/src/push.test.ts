import { Client } from '@modelcontextprotocol/client'
import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { expect, it, vi } from 'vitest'
import { push } from './push'

it('closes and rejects when setup is aborted during subscribe', async () => {
  const abort = new AbortController()
  const close = vi.fn(async () => {})
  const events = new EventsClientExtension()
  const failure = new Error('connection closed')
  vi.spyOn(events, 'subscribe').mockImplementationOnce(async () => {
    abort.abort()
    throw failure
  })
  const connection = {
    client: new Client({ name: 'test', version: '1' }),
    close,
    events,
  }
  const subscribe = push(connection, { name: 'event' }, { signal: abort.signal, onError: vi.fn() })
  await expect(subscribe).rejects.toBe(failure)
  expect(close).toHaveBeenCalled()
})
