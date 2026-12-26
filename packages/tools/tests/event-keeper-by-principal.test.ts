import { createMemoryStore } from '@mcp-events-bridge/core'
import { expect, it, vi } from 'vitest'
import { createEventKeeperByPrincipal } from '../src/bridge/event-keeper-by-principal'
import { createReadTool } from '../src/events-tools/tools/read'

const event = { name: 'todo.created', data: { title: '牛乳を買う' } }

it('保存すると id だけの参照を返し、本人は id で中身を取り出せる', async () => {
  const keeper = createEventKeeperByPrincipal(createMemoryStore())
  const ref = await keeper.keep('alice', event)
  expect(ref).toEqual({ id: expect.any(String), name: 'todo.created', tool: 'events_read_by_id' })
  expect(await keeper.read('alice', ref.id)).toMatchObject(event)
})

it('他人の id を知っていても取り出せず、自分の場所の外も読めない', async () => {
  const store = createMemoryStore()
  const keeper = createEventKeeperByPrincipal(store)
  const { id } = await keeper.keep('alice', event)
  expect(await keeper.read('mallory', id)).toBeNull()

  // 保存先がキーをパスとして読む場合でも、自分の場所から出られない。
  const get = vi.spyOn(store, 'get')
  await keeper.read('mallory', `../alice/${id}`)
  await keeper.read('mallory/../alice', id)
  expect(get.mock.calls).toEqual([
    [expect.stringMatching(/^mallory\/[^/]+$/)],
    [expect.stringMatching(/^mallory%2F[^/]+\/[^/]+$/)],
  ])
})

it('events_read_by_id: 見つからなければ、エージェントに理由を伝える', async () => {
  const tool = createReadTool({ read: async () => null })
  await expect(tool.execute({ id: 'evt_1' }, undefined)).rejects.toThrow(
    'Event not found or expired.',
  )
})
