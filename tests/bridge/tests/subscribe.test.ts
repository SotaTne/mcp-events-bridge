import type { SubscriptionDelivery } from '@mcp-events-bridge/tools'
import { describe, expect, it, vi } from 'vitest'
import { authOf } from '../app/server'
import { createProcess, createShared } from '../app/subscriptions'

const target = { name: 'todo.created', arguments: { project: '仕事' } }
const alice = authOf('alice')
const mallory = authOf('mallory')

// push でも webhook でも、エージェントから見た動きは同じ。
describe.each<SubscriptionDelivery>(['push', 'webhook'])('%s', (mode) => {
  it('購読すると本人のイベントだけが通知され、id で中身を取り出せる', async () => {
    const { bridge, createTodo, notifications } = createProcess([mode])
    expect(await bridge.subscribe(target, alice)).toMatchObject({
      name: 'todo.created',
      delivery: mode,
    })

    await createTodo('mallory', '他人のタスク')
    await createTodo('alice', '自分のタスク')

    expect(notifications).toEqual([
      {
        principal: 'alice',
        id: expect.any(String),
        text: `[mcp-events:events_fetch] todo.created id=${notifications[0]?.id}`,
      },
    ])
    expect(await bridge.fetch(notifications[0]!.id, alice)).toMatchObject({
      name: 'todo.created',
      data: { owner: 'alice', title: '自分のタスク' },
    })
  })

  it('他人の id を知っていても、イベントは取り出せない', async () => {
    const shared = createShared()
    const { bridge, createTodo, notifications } = createProcess([mode], { shared })
    await bridge.subscribe(target, alice)
    await createTodo('alice', '自分のタスク')
    const { id } = notifications[0]!
    expect(await bridge.fetch(id, mallory)).toBeNull()

    // 保存先がパスとして読む場合でも、自分の場所から出られない。
    const get = vi.spyOn(shared.store, 'get')
    await bridge.fetch(`../alice/${id}`, mallory)
    expect(get.mock.calls).toEqual([[expect.stringMatching(/^mallory\/[^/]+$/)]])
  })

  it('解除すると通知が止まり、もう一度解除すると購読がないと伝える', async () => {
    const { bridge, createTodo, notifications } = createProcess([mode])
    await bridge.subscribe(target, alice)
    await bridge.unsubscribe(target, alice)
    await createTodo('alice', '解除後')
    expect(notifications).toEqual([])
    await expect(bridge.unsubscribe(target, alice)).rejects.toThrow('Not subscribed')
  })

  it('他人の購読は解除できない', async () => {
    const { bridge, createTodo, titlesOf } = createProcess([mode])
    await bridge.subscribe(target, alice)
    await expect(bridge.unsubscribe(target, mallory)).rejects.toThrow('Not subscribed')
    await createTodo('alice', '届く')
    expect(await titlesOf('alice', alice)).toEqual(['届く'])
  })

  it('同じ引数で購読し直しても、通知は 1 回だけ。引数の順番は関係ない', async () => {
    const { bridge, createTodo, titlesOf } = createProcess([mode])
    const args = { project: '仕事', label: '急ぎ' }
    await bridge.subscribe({ name: 'todo.created', arguments: args }, alice)
    const reordered = { label: '急ぎ', project: '仕事' }
    await bridge.subscribe({ name: 'todo.created', arguments: reordered }, alice)
    await createTodo('alice', '1 回')
    expect(await titlesOf('alice', alice)).toEqual(['1 回'])
  })

  it('誰かわからない呼び出しは断る', async () => {
    const { bridge } = createProcess([mode])
    await expect(bridge.subscribe(target, undefined)).rejects.toThrow('identify')
    await expect(bridge.fetch('evt_1', undefined)).rejects.toThrow('identify')
  })

  it('参照に書けないイベント名は、届くたびに失敗する前に断る', async () => {
    const { bridge } = createProcess([mode])
    await expect(bridge.subscribe({ name: 'todo created' }, alice)).rejects.toThrow(
      'Invalid event name',
    )
  })

  it('サーバーが購読を終わらせたら、アプリに知らせる', async () => {
    const { bridge, terminate, errors } = createProcess([mode])
    await bridge.subscribe(target, alice)
    await terminate()
    expect(errors).toHaveLength(1)
    await expect(bridge.unsubscribe(target, alice)).rejects.toThrow('Not subscribed')
  })

  it('close すると受け取りをやめる', async () => {
    const { bridge, createTodo, notifications } = createProcess([mode])
    await bridge.subscribe(target, alice)
    await bridge.close()
    await createTodo('alice', '終了後')
    expect(notifications).toEqual([])
  })
})

describe('push と webhook の両方', () => {
  it.each<[SubscriptionDelivery, SubscriptionDelivery]>([
    ['push', 'webhook'],
    ['webhook', 'push'],
  ])('%s から %s に変えると入れ替わり、通知は 1 回だけ', async (from, to) => {
    const { bridge, createTodo, titlesOf } = createProcess(['push', 'webhook'])
    await bridge.subscribe({ ...target, delivery: from }, alice)
    await createTodo('alice', '前')
    expect(await bridge.subscribe({ ...target, delivery: to }, alice)).toMatchObject({
      delivery: to,
    })
    await createTodo('alice', '後')
    expect(await titlesOf('alice', alice)).toEqual(['前', '後'])

    await bridge.unsubscribe(target, alice)
    await expect(bridge.unsubscribe(target, alice)).rejects.toThrow('Not subscribed')
  })

  it('指定しなければ、先に書いたうちイベントが対応しているほうを使う', async () => {
    const pushFirst = createProcess(['push', 'webhook']).bridge
    expect(await pushFirst.subscribe(target, alice)).toMatchObject({ delivery: 'push' })
    const webhookFirst = createProcess(['webhook', 'push']).bridge
    expect(await webhookFirst.subscribe(target, alice)).toMatchObject({ delivery: 'webhook' })
    expect(await webhookFirst.subscribe({ name: 'push.only' }, alice)).toMatchObject({
      delivery: 'push',
    })
  })
})

describe('webhook だけの動き', () => {
  it('購読したのとは別のプロセスでも受け取れる', async () => {
    const shared = createShared()
    await createProcess(['webhook'], { shared }).bridge.subscribe(target, alice)
    const other = createProcess(['webhook'], { shared })
    await other.createTodo('alice', '別のプロセス')
    expect(await other.titlesOf('alice', alice)).toEqual(['別のプロセス'])
  })

  it('利用者ごとにホストを、購読ごとに URL を分ける', async () => {
    const { bridge, urls } = createProcess(['webhook'])
    await bridge.subscribe(target, alice)
    await bridge.subscribe({ ...target, arguments: { project: '私用' } }, alice)
    await bridge.subscribe(target, mallory)
    expect(urls.size).toBe(3)
    expect(new Set(Array.from(urls, (url) => new URL(url).hostname)).size).toBe(2)
  })

  it('送り直しても失敗したら、次に届いたときに取りこぼしを知らせる', async () => {
    let failures = 2
    const { bridge, createTodo, titlesOf, errors } = createProcess(['webhook'], {
      onPublish() {
        if (failures-- > 0) throw new Error('chat is down')
      },
    })
    await bridge.subscribe(target, alice)
    await createTodo('alice', '失われる')
    await createTodo('alice', '次')
    expect(await titlesOf('alice', alice)).toEqual(['次'])
    expect(errors.map(({ message }) => message)).toEqual([
      expect.stringContaining('may have missed events'),
    ])
  })

  it('通知に失敗すると、サーバーが送り直す', async () => {
    let attempts = 0
    const { bridge, createTodo, titlesOf } = createProcess(['webhook'], {
      onPublish() {
        attempts += 1
        if (attempts === 1) throw new Error('chat is down')
      },
    })
    await bridge.subscribe(target, alice)
    await createTodo('alice', '2 回目で届く')
    expect(await titlesOf('alice', alice)).toEqual(['2 回目で届く'])
  })

  it('期限はサーバーが決め、購読し直すと延びる', async () => {
    const { bridge } = createProcess(['webhook'])
    const first = await bridge.subscribe(target, alice)
    await new Promise((resolve) => setTimeout(resolve, 5))
    const next = await bridge.subscribe(target, alice)
    expect(Date.parse(next.refreshBefore!)).toBeGreaterThan(Date.parse(first.refreshBefore!))
  })
})

describe('push だけの動き', () => {
  it('通知に失敗しても、知らせて次のイベントへ進む', async () => {
    const failure = new Error('chat is down')
    let attempts = 0
    const { bridge, createTodo, titlesOf, errors } = createProcess(['push'], {
      onPublish() {
        attempts += 1
        if (attempts === 1) throw failure
      },
    })
    await bridge.subscribe(target, alice)
    await createTodo('alice', '失敗')
    await createTodo('alice', '次')
    expect(await titlesOf('alice', alice)).toEqual(['次'])
    expect(errors).toEqual([failure])
  })

  it('認証の期限が切れると、届いたイベントを渡さずに終わる', async () => {
    const { bridge, createTodo, notifications } = createProcess(['push'])
    const expiresAt = Math.floor(Date.now() / 1000)
    expect(await bridge.subscribe(target, { ...alice, expiresAt })).toMatchObject({
      refreshBefore: new Date(expiresAt * 1000).toISOString(),
    })
    await createTodo('alice', '期限後')
    expect(notifications).toEqual([])
    await expect(bridge.unsubscribe(target, alice)).rejects.toThrow('Not subscribed')
  })

  it('処理の途中で購読し直しても、残りのイベントを落とさず、重ねもしない', async () => {
    let release = () => {}
    const blocked = new Promise<void>((resolve) => (release = resolve))
    const { bridge, createTodo, titlesOf } = createProcess(['push'], { onPublish: () => blocked })
    await bridge.subscribe(target, alice)
    for (const title of ['1', '2', '3']) await createTodo('alice', title)

    const renewing = bridge.subscribe(target, alice)
    release()
    await renewing
    await createTodo('alice', '4')

    expect((await titlesOf('alice', alice)).sort()).toEqual(['1', '2', '3', '4'])
  })

  it('同時に購読しても、残るのは 1 つだけ', async () => {
    const { bridge, createTodo, titlesOf } = createProcess(['push'])
    const results = await Promise.allSettled([
      bridge.subscribe(target, alice),
      bridge.subscribe(target, alice),
    ])
    expect(results.map(({ status }) => status)).toEqual(['rejected', 'fulfilled'])
    await createTodo('alice', '1 回')
    expect(await titlesOf('alice', alice)).toEqual(['1 回'])
  })
})
