import { Client } from '@modelcontextprotocol/client'
import {
  EventsClientExtension,
  type EventSubscription,
} from '@modelcontextprotocol/client/ext/events'
import { expect, it, vi } from 'vitest'
import { subscribePush } from './push'

// Opening, cancelling and breaking out of a stream on a live server are covered in
// tests/pipe/local. These cases need control over when the SDK resolves and fails.

function createFakeSubscription(stream: Partial<EventSubscription> = {}) {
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
  const abortController = new AbortController()
  const onError = vi.fn()
  const openStream = () =>
    subscribePush(connection, { name: 'event' }, { signal: abortController.signal, onError })
  return { abortController, close, onError, subscribe, openStream }
}

it.each([
  ['the SDK rejects', 'none', 'failure'],
  ['aborted while the SDK subscribes', 'during', 'failure'],
  ['aborted just as the SDK resolves', 'after', 'reason'],
] as const)('setup closes the connection when %s', async (_, when, rejectsWith) => {
  const { abortController, close, subscribe, openStream } = createFakeSubscription()
  const failure = new Error('subscribe failed')
  subscribe.mockImplementationOnce(async () => {
    if (when !== 'none') abortController.abort()
    if (when === 'after') return {} as EventSubscription
    throw failure
  })
  await expect(openStream()).rejects.toBe(
    rejectsWith === 'failure' ? failure : abortController.signal.reason,
  )
  expect(close).toHaveBeenCalled()
})

it('aborting after setup closes the connection and ends the loop', async () => {
  const { abortController, close, openStream } = createFakeSubscription()
  const subscription = await openStream()
  expect(close).not.toHaveBeenCalled()
  const reading = (async () => {
    for await (const _ of subscription);
  })()
  abortController.abort()
  await reading
  expect(close).toHaveBeenCalled()
})

it('aborting once closed does nothing', async () => {
  const { abortController, close, onError, openStream } = createFakeSubscription()
  await (await openStream()).cancel()
  abortController.abort()
  expect(close).toHaveBeenCalledOnce()
  expect(onError).not.toHaveBeenCalled()
})

it.each([
  ['the stream fails while iterating', 'iterate'],
  ['the SDK fails to cancel', 'cancel'],
] as const)('closes the connection and passes the error on when %s', async (_, stage) => {
  const failure = new Error(stage)
  const { close, openStream } = createFakeSubscription(
    stage === 'iterate'
      ? { [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(failure) }) }
      : { cancel: async () => Promise.reject(failure) },
  )
  const subscription = await openStream()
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
    const { abortController, close, onError, subscribe, openStream } = createFakeSubscription({
      [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(failure) }),
    })
    close.mockRejectedValue(closeFailure)
    if (stage !== 'the loop fails') {
      subscribe.mockImplementationOnce(async () => {
        if (stage === 'setup is aborted') abortController.abort()
        throw failure
      })
    }
    const readAll = async () => {
      for await (const _ of await openStream());
    }
    await expect(readAll()).rejects.toBe(failure)
    expect(onError.mock.calls).toEqual([[closeFailure]])
  },
)

it('cancelling succeeds and reports a close failure', async () => {
  const closeFailure = new Error('close failed')
  const { close, onError, openStream } = createFakeSubscription()
  close.mockRejectedValue(closeFailure)
  await (await openStream()).cancel()
  expect(onError.mock.calls).toEqual([[closeFailure]])
})
