import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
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

it('本人のイベントだけを保存して id を知らせ、解除すると止まる', async () => {
  const { bridge, emit, notified, open } = createPushApp()
  await bridge.subscribe(target, alice)
  await emit('mallory', '他人のタスク')
  await emit('alice', '自分のタスク')
  await vi.waitFor(() => expect(notified).toHaveLength(1))
  expect(await bridge.read(notified[0]!.id, alice)).toMatchObject({
    name: 'todo.created',
    data: { owner: 'alice', title: '自分のタスク' },
  })

  await bridge.unsubscribe(target, alice)
  await vi.waitFor(() => expect(open.size).toBe(0))
  await emit('alice', '解除後')
  await settle()
  expect(notified).toHaveLength(1)
  await expect(bridge.unsubscribe(target, alice)).rejects.toThrow('Not subscribed')
})

it('他人の購読は解除できず、他人のイベントは読めない', async () => {
  const { bridge, emit, notified } = createPushApp()
  await bridge.subscribe(target, alice)
  await expect(bridge.unsubscribe(target, mallory)).rejects.toThrow('Not subscribed')
  await emit('alice', '届く')
  await vi.waitFor(() => expect(notified).toHaveLength(1))
  expect(await bridge.read(notified[0]!.id, mallory)).toBeNull()
})

it('誰かわからない呼び出しと、参照に書けないイベント名は断る', async () => {
  const { bridge } = createPushApp()
  await expect(bridge.subscribe(target, undefined)).rejects.toThrow('identify')
  await expect(bridge.read('evt_1', undefined)).rejects.toThrow('identify')
  await expect(bridge.subscribe({ name: 'todo created' }, alice)).rejects.toThrow(
    'Invalid event name',
  )
})

describe('principalOf: 利用者を調べてから答える', () => {
  it('購読、読み取り、解除のどれも、答えを待って本人として扱う', async () => {
    const { bridge, emit, notified } = createPushApp({
      principalOf: async (authInfo) => authInfo?.clientId,
    })
    await bridge.subscribe(target, alice)
    await emit('alice', '自分のタスク')
    await vi.waitFor(() => expect(notified).toMatchObject([{ principal: 'alice' }]))
    expect(await bridge.read(notified[0]!.id, alice)).not.toBeNull()
    expect(await bridge.read(notified[0]!.id, mallory)).toBeNull()
    await expect(bridge.subscribe(target, undefined)).rejects.toThrow('identify')
    await bridge.unsubscribe(target, alice)
  })

  it('調べるのに失敗したら、その失敗で断り、購読を始めない', async () => {
    const failure = new Error('database down')
    const { bridge, open } = createPushApp({ principalOf: () => Promise.reject(failure) })
    await expect(bridge.subscribe(target, alice)).rejects.toBe(failure)
    expect(open.size).toBe(0)
  })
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
      async notify({ id }) {
        titles.push((await bridge.read(id, alice))?.data)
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

describe('1 件の失敗。次のイベントは届き、購読は終わらない', () => {
  /** 1 件目は失敗し、2 件目は通る。 */
  async function emitTwo(options: Parameters<typeof createPushApp>[0], tried: Mock) {
    const app = createPushApp(options)
    await app.bridge.subscribe(target, alice)
    await app.emit('alice', '失敗')
    await app.emit('alice', '次')
    await vi.waitFor(() => expect(tried).toHaveBeenCalledTimes(2))
    expect(app.ends).toEqual([])
    return app
  }
  const failure = new Error('down')

  it('通知の失敗は onNotifyFail に届き、その ref でイベントを読める', async () => {
    const notify = vi.fn().mockRejectedValueOnce(failure)
    const onNotifyFail = vi.fn()
    const { bridge, errors } = await emitTwo({ notify, onNotifyFail }, notify)
    const [ref] = notify.mock.calls[0]!
    expect(onNotifyFail.mock.calls).toEqual([[failure, { principal: 'alice', ref }]])
    expect((await bridge.read(ref.id, alice))?.data).toMatchObject({ title: '失敗' })
    expect(errors).toEqual([])
  })

  it('onNotifyFail を省略すると、通知の失敗は onError に届く', async () => {
    const notify = vi.fn().mockRejectedValueOnce(failure)
    const { errors } = await emitTwo({ notify }, notify)
    expect(errors).toEqual([failure])
  })

  it('onNotifyFail も失敗すると、その失敗が onError に届く', async () => {
    const notify = vi.fn().mockRejectedValueOnce(failure)
    const retryFailure = new Error('queue down')
    const onNotifyFail = vi.fn().mockRejectedValueOnce(retryFailure)
    const { errors } = await emitTwo({ notify, onNotifyFail }, notify)
    expect(errors).toEqual([retryFailure])
  })

  it('保存の失敗は onError に届く。渡せる ref がないので onNotifyFail は呼ばない', async () => {
    const put = vi.fn().mockRejectedValueOnce(failure)
    const onNotifyFail = vi.fn()
    const { errors } = await emitTwo({ store: { put, get: async () => null }, onNotifyFail }, put)
    expect(errors).toEqual([failure])
    expect(onNotifyFail).not.toHaveBeenCalled()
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
  ])('%s', async (_, triggerEnd, reason) => {
    const app = createPushApp()
    await app.bridge.subscribe(target, alice)
    await triggerEnd(app)
    await vi.waitFor(() => expect(app.ends).toEqual([{ ...ended, ...reason }]))
    await expect(app.bridge.unsubscribe(target, alice)).rejects.toThrow('Not subscribed')
    await vi.waitFor(() => expect(app.open.size).toBe(0))
  })

  it.each<[string, (app: App) => unknown]>([
    ['イベントが届いたとき。中身は渡さない', ({ emit }) => emit('alice', '期限後')],
    ['つなぎ直すとき。サーバーには送らない', ({ disconnect }) => disconnect()],
  ])('期限切れに気づく: %s', async (_, triggerEnd) => {
    vi.useFakeTimers({ toFake: ['Date'], now })
    const app = createPushApp()
    expect(await app.bridge.subscribe(target, inOneHour)).toEqual({
      name: 'todo.created',
      refreshBefore: '2026-01-01T01:00:00.000Z',
    })
    vi.setSystemTime(now + 3600_000)
    const sent = app.requests.length
    await triggerEnd(app)
    await vi.waitFor(() => expect(app.ends).toEqual([{ ...ended, reason: 'expired' }]), 3000)
    await settle()
    expect(app.notified).toEqual([])
    expect(app.requests).toHaveLength(sent)
  })

  it('購読し直しに失敗すると、前の購読が終わったと知らせる', async () => {
    const { bridge, ends } = createPushApp()
    await bridge.subscribe(target, alice)
    await expect(bridge.subscribe(target, { ...alice, expiresAt: 0 })).rejects.toThrow('expired')
    expect(ends).toEqual([{ ...ended, reason: 'expired' }])
  })

  it('省略すると、サーバーが終わらせた理由は onError に届く', async () => {
    const { bridge, terminate, errors } = createPushApp({ onSubscriptionEnd: undefined })
    await bridge.subscribe(target, alice)
    await terminate()
    await vi.waitFor(() => expect(errors).toMatchObject([{ message: 'revoked' }]))
  })

  it('始められなかった購読では呼ばない', async () => {
    const { bridge, ends } = createPushApp()
    await expect(bridge.subscribe(target, { ...alice, expiresAt: 0 })).rejects.toThrow('expired')
    await expect(bridge.subscribe({ name: 'missing' }, alice)).rejects.toThrow()
    expect(ends).toEqual([])
  })

  it('接続が切れてつなぎ直しただけでは呼ばず、続けて届く', async () => {
    const { bridge, emit, disconnect, titlesOf, notified, ends } = createPushApp()
    await bridge.subscribe(target, alice)
    disconnect()
    await emit('alice', '切れている間')
    await vi.waitFor(() => expect(notified).toHaveLength(1), 3000)
    expect(await titlesOf(alice)).toEqual(['切れている間'])
    expect(ends).toEqual([])
  })
})
