import { createMemoryStore } from '@mcp-events-bridge/core'
import { expect, it, vi } from 'vitest'
import { createEventBox } from '../src/bridge/event-box'
import { fetchTool } from '../src/events-tools/fetch'

const event = { name: 'todo.created', data: { title: '牛乳を買う' } }

it('保存すると id だけの参照を返し、本人は id で中身を取り出せる', async () => {
  const box = createEventBox(createMemoryStore())
  const ref = await box.put('alice', event)
  expect(ref).toEqual({ id: expect.any(String), name: 'todo.created', tool: 'events_fetch' })
  expect(await box.fetch('alice', ref.id)).toMatchObject(event)
})

it('他人の id を知っていても取り出せず、自分の場所の外も読めない', async () => {
  const store = createMemoryStore()
  const box = createEventBox(store)
  const { id } = await box.put('alice', event)
  expect(await box.fetch('mallory', id)).toBeNull()

  // 保存先がキーをパスとして読む場合でも、自分の場所から出られない。
  const get = vi.spyOn(store, 'get')
  await box.fetch('mallory', `../alice/${id}`)
  await box.fetch('mallory/../alice', id)
  expect(get.mock.calls).toEqual([
    [expect.stringMatching(/^mallory\/[^/]+$/)],
    [expect.stringMatching(/^mallory%2F[^/]+\/[^/]+$/)],
  ])
})

it('events_fetch: 見つからなければ、エージェントに理由を伝える', async () => {
  const tool = fetchTool({ fetch: async () => null })
  await expect(tool.execute({ id: 'evt_1' }, undefined)).rejects.toThrow(
    'Event not found or expired.',
  )
})
