import { expect, it } from 'vitest'
import { auth, observe, params } from '../tests/observe'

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
