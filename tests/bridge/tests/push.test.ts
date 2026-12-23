import { createEventToolDefinitions } from '@mcp-events-bridge/tools'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPushApp } from '../app/push'
import { authOf } from '../app/server'

const target = { name: 'todo.created', arguments: { project: '仕事' } }
const alice = authOf('alice')
const mallory = authOf('mallory')
const now = Date.parse('2026-01-01T00:00:00Z')
const inOneHour = { ...alice, expiresAt: now / 1000 + 3600 }

/** Long enough for anything still on its way in this process to arrive. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

afterEach(() => {
  vi.useRealTimers()
})

it('ツール: 購読し、届いた id で中身を取り出し、解除できる', async () => {
  const { bridge, emit, published } = createPushApp()
  const tools = createEventToolDefinitions(bridge)
  expect(tools.map(({ name }) => name)).toEqual([
    'events_list',
    'events_subscribe',
    'events_unsubscribe',
    'events_fetch',
  ])
  const call = (name: string, args: Record<string, unknown>) =>
    tools.find((tool) => tool.name === name)!.execute(args, alice)

  expect(await call('events_subscribe', target)).toEqual({
    name: 'todo.created',
    refreshBefore: null,
  })
  await emit('mallory', '他人のタスク')
  await emit('alice', '自分のタスク')
  await vi.waitFor(() => expect(published).toHaveLength(1))
  expect(await call('events_fetch', { id: published[0]!.id })).toMatchObject({
    name: 'todo.created',
    data: { owner: 'alice', title: '自分のタスク' },
  })

  expect(await call('events_unsubscribe', target)).toEqual({
    name: 'todo.created',
    status: 'inactive',
  })
  await emit('alice', '解除後')
  await settle()
  expect(published).toHaveLength(1)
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
  it('引数の順番が違っても置き換わり、通知は 1 回だけ。終わりとは知らせない', async () => {
    const { bridge, emit, titlesOf, ends, open } = createPushApp()
    const subscribe = (args: Record<string, unknown>) =>
      bridge.subscribe({ name: 'todo.created', arguments: args }, alice)
    await subscribe({ project: '仕事', label: '急ぎ' })
    await subscribe({ label: '急ぎ', project: '仕事' })
    await vi.waitFor(() => expect(open.size).toBe(1))
    await emit('alice', '1 回')
    await settle()
    expect(await titlesOf(alice)).toEqual(['1 回'])
    expect(ends).toEqual([])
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

describe('onPublishFail: 1 件の通知の失敗。購読は続く', () => {
  const failure = new Error('chat is down')
  const failOnce = () => vi.fn().mockRejectedValueOnce(failure)

  it('誰のどのイベントかを知らせ、次のイベントへ進む', async () => {
    const onPublish = failOnce()
    const onPublishFail = vi.fn()
    const { bridge, emit, ends, errors } = createPushApp({ onPublish, onPublishFail })
    await bridge.subscribe(target, alice)
    await emit('alice', '失敗')
    await emit('alice', '次')
    await vi.waitFor(() => expect(onPublish).toHaveBeenCalledTimes(2))

    expect(onPublishFail.mock.calls).toEqual([
      [failure, { principal: 'alice', ref: onPublish.mock.calls[0]![0] }],
    ])
    const { id } = onPublishFail.mock.calls[0]![1].ref
    expect(await bridge.fetch(id, alice)).toMatchObject({ data: { title: '失敗' } })
    expect({ ends, errors }).toEqual({ ends: [], errors: [] })
  })

  it('省略すると onError に届く', async () => {
    const { bridge, emit, errors } = createPushApp({ onPublish: failOnce() })
    await bridge.subscribe(target, alice)
    await emit('alice', '失敗')
    await vi.waitFor(() => expect(errors).toEqual([failure]))
  })

  it('保存の失敗では呼ばず、onError に届く。送り直すものがないため', async () => {
    const onPublishFail = vi.fn()
    const store = { put: async () => Promise.reject(failure), get: async () => null }
    const { bridge, emit, errors } = createPushApp({ store, onPublishFail })
    await bridge.subscribe(target, alice)
    await emit('alice', '保存できない')
    await vi.waitFor(() => expect(errors).toEqual([failure]))
    expect(onPublishFail).not.toHaveBeenCalled()
  })
})

describe('onSubscriptionEnd: 購読の終わり。もう届かない', () => {
  type App = ReturnType<typeof createPushApp>
  const ended = { principal: 'alice', ...target }

  it.each<[string, (app: App) => unknown, object]>([
    [
      '本人が解除した',
      ({ bridge }) => bridge.unsubscribe(target, alice),
      { reason: 'unsubscribed' },
    ],
    [
      'サーバーが終わらせた',
      ({ terminate }) => terminate(),
      { reason: 'terminated', error: expect.objectContaining({ message: 'revoked' }) },
    ],
  ])('%s', async (_, act, reason) => {
    const app = createPushApp()
    await app.bridge.subscribe(target, alice)
    await act(app)
    await vi.waitFor(() => expect(app.ends).toEqual([{ ...ended, ...reason }]))
    await expect(app.bridge.unsubscribe(target, alice)).rejects.toThrow('Not subscribed')
    await vi.waitFor(() => expect(app.open.size).toBe(0))
  })

  it.each<[string, (app: App) => unknown]>([
    ['イベントが届いたとき。中身は渡さない', ({ emit }) => emit('alice', '期限後')],
    ['つなぎ直すとき。サーバーには送らない', ({ disconnect }) => disconnect()],
  ])('期限切れに気づく: %s', async (_, act) => {
    vi.useFakeTimers({ toFake: ['Date'], now })
    const app = createPushApp()
    expect(await app.bridge.subscribe(target, inOneHour)).toEqual({
      name: 'todo.created',
      refreshBefore: '2026-01-01T01:00:00.000Z',
    })
    vi.setSystemTime(now + 3600_000)
    const sent = app.requests.length
    await act(app)
    await vi.waitFor(() => expect(app.ends).toEqual([{ ...ended, reason: 'expired' }]), 3000)
    await settle()
    expect(app.published).toEqual([])
    expect(app.requests).toHaveLength(sent)
  })

  it('購読し直しに失敗すると、前の購読が終わったと知らせる', async () => {
    const { bridge, ends } = createPushApp()
    await bridge.subscribe(target, alice)
    await expect(bridge.subscribe(target, { ...alice, expiresAt: 0 })).rejects.toThrow('expired')
    expect(ends).toEqual([{ ...ended, reason: 'expired' }])
  })

  it('始められなかった購読では呼ばない', async () => {
    const { bridge, ends } = createPushApp()
    await expect(bridge.subscribe(target, { ...alice, expiresAt: 0 })).rejects.toThrow('expired')
    await expect(bridge.subscribe({ name: 'missing' }, alice)).rejects.toThrow()
    expect(ends).toEqual([])
  })

  it('接続が切れてつなぎ直しただけでは呼ばず、続けて届く', async () => {
    const { bridge, emit, disconnect, titlesOf, published, ends } = createPushApp()
    await bridge.subscribe(target, alice)
    disconnect()
    await emit('alice', '切れている間')
    await vi.waitFor(() => expect(published).toHaveLength(1), 3000)
    expect(await titlesOf(alice)).toEqual(['切れている間'])
    expect(ends).toEqual([])
  })
})
