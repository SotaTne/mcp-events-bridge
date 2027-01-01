import type { AuthInfo } from '@modelcontextprotocol/server'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { createEventInboxByPrincipal } from './event-inbox-by-principal'
import { createMemoryEventStore } from './memory-event-store'
import { createSubscriptionOperations, type Subscriber } from './subscription-operations'
import type { SubscriptionOptions } from './types'

const target = { name: 'todo.created', arguments: { project: '仕事' } }
const alice: AuthInfo = { token: 'token', clientId: 'alice', scopes: [] }

function setUp({
  principalOf = async (info) => info?.clientId,
  destinationOf = () => undefined,
  createConnector = () => ({ sendMessage() {} }),
}: Partial<SubscriptionOptions> = {}) {
  const subscribe = vi.fn<Subscriber['subscribe']>(async () => ({ expiresAt: null }))
  const unsubscribe = vi.fn<Subscriber['unsubscribe']>(async () => true)
  const subscriptionsOf = vi.fn<Subscriber['subscriptionsOf']>(async () => [])
  const inbox = createEventInboxByPrincipal(createMemoryEventStore())
  const subscriber = { subscribe, unsubscribe, subscriptionsOf }
  return {
    ...subscriber,
    inbox,
    operations: createSubscriptionOperations({
      principalOf,
      destinationOf,
      createConnector,
      inbox,
      subscriber,
    }),
  }
}

it('利用者を調べるのを待ち、本人として購読、確認、読み取り、解除をする', async () => {
  const { operations, inbox, subscribe, unsubscribe, subscriptionsOf } = setUp()
  await operations.subscribe(target, alice)
  expect(subscribe).toHaveBeenCalledWith(
    { principal: 'alice' },
    expect.objectContaining(target),
    alice,
  )
  await operations.status(alice)
  expect(subscriptionsOf).toHaveBeenCalledWith('alice', alice)
  const { ref } = await inbox.put({ principal: 'alice' }, target, {
    name: 'todo.created',
    data: {},
  })
  expect(await operations.read(ref.id, alice)).not.toBeNull()
  await operations.unsubscribe(target, alice)
  expect(unsubscribe).toHaveBeenCalledWith({ principal: 'alice' }, target, alice)
})

// 型を通り抜けて来ることがある。たとえば members['toString'] は関数になる。
it.each([{ id: 1 }, () => 'alice', '\ud800'])(
  '利用者の名前が文字列として正しくなければ、ほかの人と混ざらないよう断る: %o',
  async (principal) => {
    const { operations, subscribe } = setUp({ principalOf: () => principal as string })
    await expect(operations.subscribe(target, alice)).rejects.toThrow('can identify')
    await expect(operations.read('evt_1', alice)).rejects.toThrow('can identify')
    expect(subscribe).not.toHaveBeenCalled()
  },
)

it('依頼から決めた届け先の購読として、購読、確認、解除をする', async () => {
  const destinationOf = vi.fn<SubscriptionOptions['destinationOf']>(
    async ({ _meta }) => `codex:${_meta?.thread}`,
  )
  const { operations, subscribe, unsubscribe, subscriptionsOf } = setUp({ destinationOf })
  const _meta = { thread: '1' }
  const recipient = { principal: 'alice', destination: 'codex:1' }
  await operations.subscribe(target, alice, _meta)
  await operations.status(alice, _meta)
  await operations.unsubscribe(target, alice, _meta)
  expect(subscribe.mock.calls[0]![0]).toEqual(recipient)
  expect(subscriptionsOf.mock.calls).toEqual([['alice', alice]])
  expect(unsubscribe.mock.calls[0]![0]).toEqual(recipient)
  const asked = [{ principal: 'alice', authInfo: alice, _meta }]
  expect(destinationOf.mock.calls).toEqual([asked, asked, asked])
})

it('見つけた購読をそのまま渡せば、別の届け先のものでも解除する', async () => {
  const { operations, unsubscribe, subscriptionsOf } = setUp({ destinationOf: () => 'codex:1' })
  const since = { delivery: 'push', createdAt: new Date(), expiresAt: null } as const
  subscriptionsOf.mockResolvedValue([
    { ...target, destination: 'codex:2', ...since },
    { ...target, destination: undefined, ...since },
  ])
  const { destination, subscriptions } = await operations.status(alice)
  expect(destination).toBe('codex:1')
  expect(subscriptions).toMatchObject([{ destination: 'codex:2' }, { destination: null }])
  for (const subscription of subscriptions) await operations.unsubscribe(subscription, alice)
  expect(unsubscribe.mock.calls).toEqual([
    [{ principal: 'alice', destination: 'codex:2' }, target, alice],
    [{ principal: 'alice' }, target, alice],
  ])
})

it('届け先を決められなければ、その理由で断り、購読しない', async () => {
  const refusal = new Error('This conversation cannot be told apart')
  const { operations, subscribe } = setUp({ destinationOf: () => Promise.reject(refusal) })
  await expect(operations.subscribe(target, alice)).rejects.toBe(refusal)
  expect(subscribe).not.toHaveBeenCalled()
})

describe('コネクタをまだ登録していない人は', () => {
  const refusal = new Error('Register your Muse first')

  it('理由を聞いて断られ、届かない購読は作られない', async () => {
    const createConnector = vi.fn<SubscriptionOptions['createConnector']>(() =>
      Promise.reject(refusal),
    )
    const { operations, subscribe } = setUp({ destinationOf: () => 'codex:1', createConnector })
    await expect(operations.subscribe(target, alice)).rejects.toBe(refusal)
    expect(createConnector.mock.calls).toEqual([[{ principal: 'alice', destination: 'codex:1' }]])
    expect(subscribe).not.toHaveBeenCalled()
  })

  it('それでも、前からの購読を確かめ、イベントを読み、解除できる', async () => {
    const { operations, unsubscribe } = setUp({ createConnector: () => Promise.reject(refusal) })
    await operations.status(alice)
    await operations.read('evt_1', alice)
    await operations.unsubscribe(target, alice)
    expect(unsubscribe).toHaveBeenCalled()
  })
})

it('誰かわからなければ、どれも断る', async () => {
  const { operations, subscribe, unsubscribe, subscriptionsOf } = setUp()
  await expect(operations.status(undefined)).rejects.toThrow('identify')
  await expect(operations.subscribe(target, undefined)).rejects.toThrow('identify')
  await expect(operations.unsubscribe(target, undefined)).rejects.toThrow('identify')
  await expect(operations.read('evt_1', undefined)).rejects.toThrow('identify')
  expect(subscribe).not.toHaveBeenCalled()
  expect(unsubscribe).not.toHaveBeenCalled()
  expect(subscriptionsOf).not.toHaveBeenCalled()
})

it('利用者を調べるのに失敗したら、その失敗で断る', async () => {
  const failure = new Error('database down')
  const { operations, subscribe } = setUp({ principalOf: () => Promise.reject(failure) })
  await expect(operations.subscribe(target, alice)).rejects.toBe(failure)
  expect(subscribe).not.toHaveBeenCalled()
})

it('参照に書けないイベント名は、購読する前に断る', async () => {
  const { operations, subscribe } = setUp()
  await expect(operations.subscribe({ name: 'todo created' }, alice)).rejects.toThrow(
    'Invalid event name',
  )
  expect(subscribe).not.toHaveBeenCalled()
})

it('いつまでに購読し直すかを答える。終わりがなければ null', async () => {
  const { operations, subscribe } = setUp()
  expect(await operations.subscribe(target, alice)).toMatchObject({ refreshBefore: null })
  subscribe.mockResolvedValue({ expiresAt: new Date('2026-01-01T01:00:00Z') })
  expect(await operations.subscribe(target, alice)).toEqual({
    name: 'todo.created',
    refreshBefore: '2026-01-01T01:00:00.000Z',
  })
})

it('今ある購読と、それぞれの届き方と、いつ始まり、いつまでに購読し直すかを、今の時刻と一緒に答える', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-01-01T00:50:00Z') })
  onTestFinished(() => void vi.useRealTimers())
  const now = '2026-01-01T00:50:00.000Z'
  const createdAt = new Date('2026-01-01T00:00:00Z')
  const { operations, subscriptionsOf } = setUp()
  expect(await operations.status(alice)).toEqual({ now, destination: null, subscriptions: [] })
  subscriptionsOf.mockResolvedValue([
    { ...target, delivery: 'webhook', createdAt, expiresAt: new Date('2026-01-01T01:00:00Z') },
    { name: 'todo.viewed', delivery: 'push', createdAt, expiresAt: null },
  ])
  expect(await operations.status(alice)).toEqual({
    now,
    destination: null,
    subscriptions: [
      {
        ...target,
        destination: null,
        delivery: 'webhook',
        createdAt: '2026-01-01T00:00:00.000Z',
        refreshBefore: '2026-01-01T01:00:00.000Z',
      },
      {
        name: 'todo.viewed',
        arguments: {},
        destination: null,
        delivery: 'push',
        createdAt: '2026-01-01T00:00:00.000Z',
        refreshBefore: null,
      },
    ],
  })
})

it('していない購読を解除しようとしたら、そう伝える', async () => {
  const { operations, unsubscribe } = setUp()
  unsubscribe.mockResolvedValue(false)
  await expect(operations.unsubscribe(target, alice)).rejects.toThrow('Not subscribed')
})
