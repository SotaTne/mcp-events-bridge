import { expect, it } from 'vitest'
import { authOf, startServer } from '../app/server'

// できないと決めたことと、代わりにどうすれば使えるか。標準のクライアントでも同じ場面を試せるものは、
// parity-e2e の intended-differences.test.ts に置く。

const target = { name: 'todo.created', arguments: { project: '仕事' } }
const alice = authOf('alice')

it('push の購読は、別のプロセスからは見えず、解除もできない。同じプロセスに頼めばできる', async () => {
  const [first, second] = [startServer({ mode: 'push' }), startServer({ mode: 'push' })]
  await first.bridge.subscribe(target, alice)
  expect(await second.bridge.status(alice)).toMatchObject({ subscriptions: [] })
  await expect(second.bridge.unsubscribe(target, alice)).rejects.toThrow('Not subscribed')

  expect(await first.bridge.status(alice)).toMatchObject({ subscriptions: [target] })
  await first.bridge.unsubscribe(target, alice)
  expect(await first.bridge.status(alice)).toMatchObject({ subscriptions: [] })
})

it('同じイベントが 2 回出れば、2 回知らせる。ref の id が同じなので、2 回目だと見分けられる', async () => {
  const server = startServer({ mode: 'webhook' })
  await server.bridge.subscribe(target, alice)
  await server.create('牛乳', { eventId: '1' })
  await server.create('牛乳', { eventId: '1' })
  await server.create('牛乳', { eventId: '2' })
  const [first, again, another] = server.notified.map(({ id }) => id)
  expect(server.notified).toHaveLength(3)
  expect(again).toBe(first)
  expect(another).not.toBe(first)
  expect(await server.bridge.read(first!, alice)).toMatchObject({ data: { title: '牛乳' } })
})
