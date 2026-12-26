import { expect, it, vi } from 'vitest'
import {
  createTodoServer,
  params,
  auth,
  createPollOnlyServer,
  createInboxServer,
} from '../app/events'

it('list: 登録したイベントを返す', async () => {
  const { pipe } = createTodoServer()
  expect((await pipe.list({})).events.map((e) => e.name)).toEqual([params.name])
})

it('poll: null カーソルでは過去のイベントを返さない', async () => {
  const { pipe, todo } = createTodoServer()
  await todo.emit({ data: { seq: 0 } })
  expect((await pipe.poll({ ...params, cursor: null })).events).toEqual([])
})

async function firstPage() {
  const { pipe, todo } = createTodoServer()
  const { cursor } = await pipe.poll(params)
  for (const seq of [1, 2]) await todo.emit({ data: { seq } })
  const page = await pipe.poll({ ...params, cursor, maxEvents: 1 })
  return { pipe, page }
}

it('poll: maxEvents でページを区切り、続きがあることを示す', async () => {
  const { page } = await firstPage()
  expect(page).toMatchObject({ events: [{ data: { seq: 1 } }], hasMore: true })
})

it('poll: 次のページに前のイベントを含めない', async () => {
  const { pipe, page } = await firstPage()
  const next = await pipe.poll({ ...params, cursor: page.cursor })
  expect(next.events.map((e) => e.data)).toEqual([{ seq: 2 }])
})

it('poll: 同時に取得しても本人宛のイベントだけを返す', async () => {
  const { createPipe, todo } = createTodoServer()
  const users = [auth, { ...auth, clientId: 'b' }]
  const first = await Promise.all(users.map((user) => createPipe(user).poll(params)))
  await todo.emit({ data: { seq: 1 } })
  const results = await Promise.all(
    users.map((user, i) => createPipe(user).poll({ ...params, cursor: first[i]!.cursor })),
  )
  expect(results.map((r) => r.events.map((e) => e.data))).toEqual([[{ seq: 1 }], []])
})

it('poll: 一覧取得後に変更されたヘッダー宣言を使う', async () => {
  const { pipe, todo, changeHeader } = createTodoServer()
  await pipe.list({})
  changeHeader()
  const first = await pipe.poll(params)
  await todo.emit({ data: { seq: 5 } })
  const next = await pipe.poll({ ...params, cursor: first.cursor })
  expect(next.events.map((e) => e.data)).toEqual([{ seq: 5 }])
})

it('poll: push が拒否された後も取得できる', async () => {
  const { pipe, target } = createPollOnlyServer()
  await expect(pipe.subscribePush(target)).rejects.toMatchObject({
    name: 'NoCompatibleDeliveryModeError',
  })
  expect((await pipe.poll(target)).events).toEqual([])
})

it('poll: check 型イベントの初回呼び出しは空になる', async () => {
  const { pipe, request } = createInboxServer()
  expect((await pipe.poll(request)).events).toEqual([])
})

it('poll: check に認証済みの利用者と取得上限を渡す', async () => {
  const check = vi.fn()
  const { pipe, request } = createInboxServer(check)
  await pipe.poll(request)
  await pipe.poll(request)
  expect(check).toHaveBeenCalledWith('a', 3)
})

it('poll: check が生成したイベントを返す', async () => {
  const { pipe, request } = createInboxServer()
  await pipe.poll(request)
  const result = await pipe.poll(request)
  expect(result.events.map((e) => e.data)).toEqual([{ owner: 'a' }])
})
