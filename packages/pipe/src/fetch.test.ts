import { expect, it, vi } from 'vitest'
import { createFetchSubscription } from './fetch'

const params = { name: 'todo.created' }
const auth = { clientId: 'app', token: 'test', scopes: [] }
const event = { eventId: 'source-id', timestamp: '2026-01-01T00:00:00Z', data: { seq: 1 } }
const ref = { id: 'stored-id', name: params.name, tool: 'events_fetch' }

function setup() {
  const subscribe = vi.fn(async () => ({
    cursor: null,
    cancel: vi.fn(async () => {}),
    async *[Symbol.asyncIterator]() {
      yield { name: params.name, ...event }
    },
  }))
  const publish = vi.fn(async () => ref)
  const onPublish = vi.fn()
  const onError = vi.fn()
  const start = createFetchSubscription(subscribe, onError)
  return {
    subscribe,
    publish,
    onPublish,
    onError,
    start: (signal?: AbortSignal) =>
      start(params, auth, { bridge: { publish }, onPublish, signal }),
  }
}

it('発生元の ID と時刻を保存し、通知には保存先の参照だけを渡す', async () => {
  const { start, publish, onPublish } = setup()
  await (
    await start()
  ).done
  expect(publish).toHaveBeenCalledExactlyOnceWith({ name: params.name, ...event })
  expect(onPublish).toHaveBeenCalledExactlyOnceWith(ref)
})

it('購読開始に失敗したら呼び出し元にエラーを返し、保存も通知もしない', async () => {
  const { start, subscribe, publish, onPublish } = setup()
  const failure = new Error('denied')
  subscribe.mockRejectedValueOnce(failure)
  await expect(start()).rejects.toBe(failure)
  expect(subscribe).toHaveBeenCalledOnce()
  expect(publish).not.toHaveBeenCalled()
  expect(onPublish).not.toHaveBeenCalled()
})

it('保存処理で中断されたら、受信済みのイベントを通知しない', async () => {
  const { start, publish, onPublish, subscribe } = setup()
  const controller = new AbortController()
  publish.mockImplementationOnce(async () => {
    controller.abort()
    return ref
  })
  await (
    await start(controller.signal)
  ).done
  expect(subscribe).toHaveBeenCalledExactlyOnceWith(params, auth, controller.signal, undefined)
  expect(publish).toHaveBeenCalledOnce()
  expect(onPublish).not.toHaveBeenCalled()
})

it('通知先が Error 以外を投げても原因を保持し、再試行しない', async () => {
  const { start, onPublish, onError } = setup()
  onPublish.mockRejectedValueOnce('offline')
  await (
    await start()
  ).done
  expect(onPublish).toHaveBeenCalledOnce()
  expect(onError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cause: 'offline' }))
})
