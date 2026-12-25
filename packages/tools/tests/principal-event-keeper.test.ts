import { createMemoryStore } from '@mcp-events-bridge/core'
import { expect, it, vi } from 'vitest'
import { createPrincipalEventKeeper } from '../src/bridge/principal-event-keeper'
import { createFetchTool } from '../src/events-tools/fetch'

const event = { name: 'todo.created', data: { title: '牛乳を買う' } }

it('保存すると id だけの参照を返し、本人は id で中身を取り出せる', async () => {
  const keeper = createPrincipalEventKeeper(createMemoryStore())
  const ref = await keeper.keep('alice', event)
  expect(ref).toEqual({ id: expect.any(String), name: 'todo.created', tool: 'events_fetch' })
  expect(await keeper.fetch('alice', ref.id)).toMatchObject(event)
})

it('他人の id を知っていても取り出せず、自分の場所の外も読めない', async () => {
  const store = createMemoryStore()
  const keeper = createPrincipalEventKeeper(store)
  const { id } = await keeper.keep('alice', event)
  expect(await keeper.fetch('mallory', id)).toBeNull()

  // 保存先がキーをパスとして読む場合でも、自分の場所から出られない。
  const get = vi.spyOn(store, 'get')
  await keeper.fetch('mallory', `../alice/${id}`)
  await keeper.fetch('mallory/../alice', id)
  expect(get.mock.calls).toEqual([
    [expect.stringMatching(/^mallory\/[^/]+$/)],
    [expect.stringMatching(/^mallory%2F[^/]+\/[^/]+$/)],
  ])
})

it('events_fetch: 見つからなければ、エージェントに理由を伝える', async () => {
  const tool = createFetchTool({ fetch: async () => null })
  await expect(tool.execute({ id: 'evt_1' }, undefined)).rejects.toThrow(
    'Event not found or expired.',
  )
})
