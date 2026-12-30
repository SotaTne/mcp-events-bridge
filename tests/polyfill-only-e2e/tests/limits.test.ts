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
