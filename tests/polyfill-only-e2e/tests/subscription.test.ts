import { expect, it, vi } from 'vitest'
import { authOf, startServer } from '../app/server'

const target = { name: 'todo.created', arguments: { project: '仕事' } }
const alice = authOf('alice')

it.each([
  ['webhook は、毎回別のプロセスでも', 'webhook'],
  ['push は、購読したプロセスで', 'push'],
] as const)('%s、購読してイベントを読み、解除すると止まる', async (_, mode) => {
  const first = startServer({ mode })
  const { shared, notified } = first
  const process = () => (mode === 'webhook' ? startServer({ mode, shared }) : first)

  await process().bridge.subscribe(target, alice)
  await process().create('牛乳')
  await vi.waitFor(() => expect(notified).toHaveLength(1))
  await process().bridge.unsubscribe(target, alice)
  await process().create('解除した後')
  await process().bridge.subscribe(target, alice)
  await process().create('購読し直した後')
  await vi.waitFor(() => expect(notified).toHaveLength(2))

  const read = notified.map(({ id }) => process().bridge.read(id, alice))
  expect(await Promise.all(read)).toMatchObject([
    { data: { title: '牛乳' } },
    { data: { title: '購読し直した後' } },
  ])
})
