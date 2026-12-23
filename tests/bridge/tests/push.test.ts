import { describe, expect, it, vi } from 'vitest'
import { createPushApp } from '../app/push'
import { authOf } from '../app/server'

const target = { name: 'todo.created', arguments: { project: '仕事' } }
const alice = authOf('alice')
const mallory = authOf('mallory')

/** Long enough for anything still on its way in this process to arrive. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

it('本人のイベントだけを保存して id を知らせ、解除すると止まる', async () => {
  const { bridge, emit, published, open } = createPushApp()
  await bridge.subscribe(target, alice)
  await emit('mallory', '他人のタスク')
  await emit('alice', '自分のタスク')
  await vi.waitFor(() => expect(published).toHaveLength(1))
  expect(await bridge.fetch(published[0]!.id, alice)).toMatchObject({
    name: 'todo.created',
    data: { owner: 'alice', title: '自分のタスク' },
  })

  await bridge.unsubscribe(target, alice)
  await vi.waitFor(() => expect(open.size).toBe(0))
  await emit('alice', '解除後')
  await settle()
  expect(published).toHaveLength(1)
  await expect(bridge.unsubscribe(target, alice)).rejects.toThrow('Not subscribed')
})

it('他人の購読は解除できず、他人のイベントは取り出せない', async () => {
  const { bridge, emit, published } = createPushApp()
  await bridge.subscribe(target, alice)
  await expect(bridge.unsubscribe(target, mallory)).rejects.toThrow('Not subscribed')
  await emit('alice', '届く')
  await vi.waitFor(() => expect(published).toHaveLength(1))
  expect(await bridge.fetch(published[0]!.id, mallory)).toBeNull()
})

it('誰かわからない呼び出しと、参照に書けないイベント名は断る', async () => {
  const { bridge } = createPushApp()
  await expect(bridge.subscribe(target, undefined)).rejects.toThrow('identify')
  await expect(bridge.fetch('evt_1', undefined)).rejects.toThrow('identify')
  await expect(bridge.subscribe({ name: 'todo created' }, alice)).rejects.toThrow(
    'Invalid event name',
  )
})

describe('同じ内容で購読し直す', () => {
  it('引数の順番が違っても置き換わり、通知は 1 回だけ', async () => {
    const { bridge, emit, titlesOf, open } = createPushApp()
    const subscribe = (args: Record<string, unknown>) =>
      bridge.subscribe({ name: 'todo.created', arguments: args }, alice)
    await subscribe({ project: '仕事', label: '急ぎ' })
    await subscribe({ label: '急ぎ', project: '仕事' })
    await vi.waitFor(() => expect(open.size).toBe(1))
    await emit('alice', '1 回')
    await settle()
    expect(await titlesOf(alice)).toEqual(['1 回'])
  })

  it('通知の途中でも、続きから受け取り、落とさず重ねない', async () => {
    let release = () => {}
    const blocked = new Promise<void>((resolve) => (release = resolve))
    const titles: unknown[] = []
    const { bridge, emit } = createPushApp({
      async onPublish({ id }) {
        titles.push((await bridge.fetch(id, alice))?.data)
        await blocked
      },
    })
    await bridge.subscribe(target, alice)
    for (const title of ['1', '2', '3']) await emit('alice', title)
    await vi.waitFor(() => expect(titles).toHaveLength(1))
    await bridge.subscribe(target, alice)
    release()
    await emit('alice', '4')
    await vi.waitFor(() => expect(titles).toHaveLength(4))
    await settle()
    expect(titles).toEqual(['1', '2', '3', '4'].map((title) => ({ owner: 'alice', title })))
  })
})

const failure = new Error('down')
it.each([
  ['保存', { store: { put: vi.fn().mockRejectedValueOnce(failure), get: async () => null } }],
  ['通知', { onPublish: vi.fn().mockRejectedValueOnce(failure) }],
])('%sに失敗したら onError に知らせ、次のイベントへ進む', async (_, options) => {
  const { bridge, emit, errors } = createPushApp(options)
  await bridge.subscribe(target, alice)
  await emit('alice', '失敗')
  await emit('alice', '次')
  const tried = 'store' in options ? options.store!.put : options.onPublish
  await vi.waitFor(() => expect(tried).toHaveBeenCalledTimes(2))
  expect(errors).toEqual([failure])
})

it('サーバーが終わらせたら onError に知らせ、購読はなくなる', async () => {
  const { bridge, terminate, errors } = createPushApp()
  await bridge.subscribe(target, alice)
  await terminate()
  await vi.waitFor(() => expect(errors).toMatchObject([{ message: 'revoked' }]))
  await expect(bridge.unsubscribe(target, alice)).rejects.toThrow('Not subscribed')
})

it('接続が切れても、つなぎ直して続きから届く', async () => {
  const { bridge, emit, disconnect, titlesOf, published } = createPushApp()
  await bridge.subscribe(target, alice)
  disconnect()
  await emit('alice', '切れている間')
  await vi.waitFor(() => expect(published).toHaveLength(1), 3000)
  expect(await titlesOf(alice)).toEqual(['切れている間'])
})
