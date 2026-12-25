import type { Client } from '@modelcontextprotocol/client'
import type { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { expect, it, vi } from 'vitest'
import { withConnection, type Connection } from './connection'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok
    reject = fail
  })
  return { promise, resolve, reject }
}

function fakeConnect(close: () => Promise<void>) {
  const connection: Connection = {
    client: {} as Client,
    events: {} as EventsClientExtension,
    close: vi.fn(close),
  }
  return { connection, connect: async () => connection }
}

it('closes only once the operation settles and resolves only once closed', async () => {
  const operation = deferred<string>()
  const closing = deferred<void>()
  const { connection, connect } = fakeConnect(() => closing.promise)
  const onError = vi.fn()
  let settled = false
  const started = vi.fn(() => operation.promise)
  const outcome = withConnection(connect, started, onError).finally(() => {
    settled = true
  })

  await vi.waitFor(() => expect(started).toHaveBeenCalledOnce())
  expect(connection.close).not.toHaveBeenCalled()
  operation.resolve('result')
  await vi.waitFor(() => expect(connection.close).toHaveBeenCalledOnce())
  expect(settled).toBe(false)
  closing.resolve()
  await expect(outcome).resolves.toBe('result')
  expect(onError).not.toHaveBeenCalled()
})

it.each(['succeeds', 'fails'])(
  'keeps the outcome and reports a close failure when the operation %s',
  async (result) => {
    const cause = new Error('operation')
    const failure = new Error('close')
    const { connection, connect } = fakeConnect(async () => Promise.reject(failure))
    const onError = vi.fn()
    const outcome = withConnection(
      connect,
      async () => {
        if (result === 'fails') throw cause
        return 'result'
      },
      onError,
    )

    if (result === 'succeeds') await expect(outcome).resolves.toBe('result')
    else await expect(outcome).rejects.toBe(cause)
    expect(connection.close).toHaveBeenCalledOnce()
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure)
  },
)
