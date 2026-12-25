import { Client } from '@modelcontextprotocol/client'
import {
  EventsClientExtension,
  type EventSubscription,
} from '@modelcontextprotocol/client/ext/events'
import { expect, it, vi } from 'vitest'
import { subscribePush } from './push'

// Opening, cancelling and breaking out of a stream on a live server are covered in
// tests/pipe/local. These cases need control over when the SDK resolves and fails.

function setup(stream: Partial<EventSubscription> = {}) {
  const events = new EventsClientExtension()
  let markClosed!: () => void
  const closed = new Promise<void>((resolve) => (markClosed = resolve))
  const close = vi.fn(async () => markClosed())
  const subscription = {
    cursor: null,
    cancel: vi.fn(async () => {}),
    // Like a live push stream, it yields nothing until its connection closes.
    [Symbol.asyncIterator]: () => ({
      next: () => closed.then(() => ({ done: true, value: undefined })),
    }),
    ...stream,
  } as unknown as EventSubscription
  const subscribe = vi.spyOn(events, 'subscribe').mockResolvedValue(subscription)
  const connection = { client: new Client({ name: 'test', version: '1' }), events, close }
  const abort = new AbortController()
  const onError = vi.fn()
  const start = () =>
    subscribePush(connection, { name: 'event' }, { signal: abort.signal, onError })
  return { abort, close, onError, subscribe, start }
}

it.each([
  ['the SDK rejects', 'none', 'failure'],
  ['aborted while the SDK subscribes', 'during', 'failure'],
  ['aborted just as the SDK resolves', 'after', 'reason'],
] as const)('setup closes the connection when %s', async (_, when, rejectsWith) => {
  const { abort, close, subscribe, start } = setup()
  const failure = new Error('subscribe failed')
  subscribe.mockImplementationOnce(async () => {
    if (when !== 'none') abort.abort()
    if (when === 'after') return {} as EventSubscription
    throw failure
  })
  await expect(start()).rejects.toBe(rejectsWith === 'failure' ? failure : abort.signal.reason)
  expect(close).toHaveBeenCalled()
})

it('aborting after setup closes the connection and ends the loop', async () => {
  const { abort, close, start } = setup()
  const subscription = await start()
  expect(close).not.toHaveBeenCalled()
  const loop = (async () => {
    for await (const _ of subscription);
  })()
  abort.abort()
  await loop
  expect(close).toHaveBeenCalled()
})

it('aborting once closed does nothing', async () => {
  const { abort, close, onError, start } = setup()
  await (await start()).cancel()
  abort.abort()
  expect(close).toHaveBeenCalledOnce()
  expect(onError).not.toHaveBeenCalled()
})

it.each([
  ['the stream fails while iterating', 'iterate'],
  ['the SDK fails to cancel', 'cancel'],
] as const)('closes the connection and passes the error on when %s', async (_, stage) => {
  const failure = new Error(stage)
  const { close, start } = setup(
    stage === 'iterate'
      ? { [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(failure) }) }
      : { cancel: async () => Promise.reject(failure) },
  )
  const subscription = await start()
  const ended =
    stage === 'iterate'
      ? (async () => {
          for await (const _ of subscription);
        })()
      : subscription.cancel()
  await expect(ended).rejects.toBe(failure)
  expect(close).toHaveBeenCalledOnce()
})

it.each(['setup fails', 'setup is aborted', 'the loop fails'] as const)(
  'keeps the original error and reports a close failure once when %s',
  async (stage) => {
    const failure = new Error(stage)
    const closeFailure = new Error('close failed')
    const { abort, close, onError, subscribe, start } = setup({
      [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(failure) }),
    })
    close.mockRejectedValue(closeFailure)
    if (stage !== 'the loop fails') {
      subscribe.mockImplementationOnce(async () => {
        if (stage === 'setup is aborted') abort.abort()
        throw failure
      })
    }
    const run = async () => {
      for await (const _ of await start());
    }
    await expect(run()).rejects.toBe(failure)
    expect(onError.mock.calls).toEqual([[closeFailure]])
  },
)

it('cancelling succeeds and reports a close failure', async () => {
  const closeFailure = new Error('close failed')
  const { close, onError, start } = setup()
  close.mockRejectedValue(closeFailure)
  await (await start()).cancel()
  expect(onError.mock.calls).toEqual([[closeFailure]])
})
