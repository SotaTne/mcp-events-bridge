import { expect, it, onTestFinished, vi } from 'vitest'
import { startServer, target } from '../app/server'

async function connect(token = 'test', onUnsubscribe = () => {}) {
  const server = await startServer(token, onUnsubscribe)
  onTestFinished(server.close)
  return server
}

it('list: 無効なトークンでは一覧を取得できない', async () => {
  const { pipe } = await connect('invalid')
  await expect(pipe.list({})).rejects.toMatchObject({ name: 'UnauthorizedError' })
})

it('list: 認証済みの呼び出しには登録済みイベントを返す', async () => {
  const { pipe } = await connect()
  const page = await pipe.list({})
  expect(page.events.map((event) => event.name)).toEqual([target.name])
})

it('poll: カーソル取得後のイベントを返す', async () => {
  const { pipe, emit } = await connect()
  const { cursor } = await pipe.poll(target)
  await emit(1)
  const page = await pipe.poll({ ...target, cursor })
  expect(page.events.map((event) => event.data)).toEqual([{ seq: 1 }])
})

it('push: HTTP ストリームで本人宛のイベントを受け取れる', async () => {
  const { pipe, emit } = await connect()
  const stream = await pipe.subscribePush(target)
  onTestFinished(() => stream.cancel())
  await emit(1)
  const next = await stream[Symbol.asyncIterator]().next()
  expect(next.value?.data).toEqual({ seq: 1 })
})

it('cancel: サーバー側の購読を一度だけ解除する', async () => {
  const closed = vi.fn()
  const { pipe } = await connect('test', closed)
  const stream = await pipe.subscribePush(target)
  await stream.cancel()
  await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce())
})
