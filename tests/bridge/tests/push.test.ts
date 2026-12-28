import { expect, it, vi } from 'vitest'
import { createPushApp } from '../app/push'
import { authOf } from '../app/server'

it('他人の購読は解除できず、他人のイベントは、id を知っていても読めない', async () => {
  const target = { name: 'todo.created', arguments: { project: '仕事' } }
  const [alice, mallory] = [authOf('alice'), authOf('mallory')]
  const { bridge, emit, notified } = createPushApp()
  await bridge.subscribe(target, alice)
  await expect(bridge.unsubscribe(target, mallory)).rejects.toThrow('Not subscribed')
  await emit('alice', '届く')
  await vi.waitFor(() => expect(notified).toHaveLength(1))
  expect(await bridge.read(notified[0]!.id, alice)).not.toBeNull()
  expect(await bridge.read(notified[0]!.id, mallory)).toBeNull()
})
