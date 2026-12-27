import { expect, it } from 'vitest'
import { createTodoServer, params, auth } from '../app/events'

it('list: 登録したイベントの種類を返す', async () => {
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
