import { expect, it } from 'vitest'
import { authOf, startServer } from '../app/server'

it('他人の購読は解除できず、他人のイベントは、id を知っていても読めない', async () => {
  const target = { name: 'todo.created', arguments: { project: '仕事' } }
  const [alice, mallory] = [authOf('alice'), authOf('mallory')]
  const { bridge, create, notifiedIds } = startServer()
  await bridge.subscribe(target, alice)
  await expect(bridge.unsubscribe(target, mallory)).rejects.toThrow('Not subscribed')
  await create('牛乳')
  const [id] = notifiedIds
  expect(await bridge.read(id!, alice)).toMatchObject({ data: { title: '牛乳' } })
  expect(await bridge.read(id!, mallory)).toBeNull()
})
