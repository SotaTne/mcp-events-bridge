import { createMemoryStore } from '@mcp-events-polyfill/core'
import type { AuthInfo } from '@modelcontextprotocol/server'
import { expect, it, vi } from 'vitest'
import { createEventKeeperByPrincipal } from './event-keeper-by-principal'
import { createSubscriptionOperations, type Subscriber } from './subscription-operations'
import type { SubscriptionOptions } from './types'

const target = { name: 'todo.created', arguments: { project: '仕事' } }
const alice: AuthInfo = { token: 'token', clientId: 'alice', scopes: [] }

function setUp(principalOf: SubscriptionOptions['principalOf'] = async (info) => info?.clientId) {
  const subscribe = vi.fn<Subscriber['subscribe']>(async () => ({ expiresAt: null }))
  const unsubscribe = vi.fn<Subscriber['unsubscribe']>(async () => true)
  const keeper = createEventKeeperByPrincipal(createMemoryStore())
  const subscriber = { subscribe, unsubscribe }
  return {
    ...subscriber,
    keeper,
    operations: createSubscriptionOperations({ principalOf, keeper, subscriber }),
  }
}

it('利用者を調べるのを待ち、本人として購読、読み取り、解除をする', async () => {
  const { operations, keeper, subscribe, unsubscribe } = setUp()
  await operations.subscribe(target, alice)
  expect(subscribe).toHaveBeenCalledWith('alice', expect.objectContaining(target), alice)
  const { id } = await keeper.keep('alice', { name: 'todo.created', data: {} })
  expect(await operations.read(id, alice)).not.toBeNull()
  await operations.unsubscribe(target, alice)
  expect(unsubscribe).toHaveBeenCalledWith('alice', target, alice)
})

it('誰かわからなければ、どれも断る', async () => {
  const { operations, subscribe, unsubscribe } = setUp()
  await expect(operations.subscribe(target, undefined)).rejects.toThrow('identify')
  await expect(operations.unsubscribe(target, undefined)).rejects.toThrow('identify')
  await expect(operations.read('evt_1', undefined)).rejects.toThrow('identify')
  expect(subscribe).not.toHaveBeenCalled()
  expect(unsubscribe).not.toHaveBeenCalled()
})

it('利用者を調べるのに失敗したら、その失敗で断る', async () => {
  const failure = new Error('database down')
  const { operations, subscribe } = setUp(() => Promise.reject(failure))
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

it('していない購読を解除しようとしたら、そう伝える', async () => {
  const { operations, unsubscribe } = setUp()
  unsubscribe.mockResolvedValue(false)
  await expect(operations.unsubscribe(target, alice)).rejects.toThrow('Not subscribed')
})
