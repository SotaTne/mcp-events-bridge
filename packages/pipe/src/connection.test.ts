import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { expect, it, vi } from 'vitest'
import { auth, observe } from '../tests/observe'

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
