import { expect, it } from 'vitest'
import { auth, observe, params } from '../tests/observe'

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
