import { expect, it, vi, afterEach } from 'vitest'
import { createMemoryWebhookSecrets, createWebhookSecrets } from './secrets'
import { MemoryStorage } from './memory-storage'
import type { TransactionalStorage } from './storage'
afterEach(() => {
  vi.useRealTimers()
})

it('仮登録の破棄と購読への紐付けを別々に処理する', async () => {
  const store = createMemoryWebhookSecrets()
  await store.prepare('a')
  await store.prepare('b')
  expect(await store.forSubscription('id')).toBeUndefined()
  await store.bind('id', 'b', null)
  expect([...(await store.pending())]).toEqual(['a'])
  await store.discard('a')
  expect([...(await store.pending())]).toEqual([])
  expect(await store.forSubscription('id')).toEqual(['b'])
  await store.delete('id')
  expect(await store.forSubscription('id')).toBeUndefined()
})

it('鍵の更新から5分経過する直前まで旧鍵も返す', async () => {
  vi.useFakeTimers()
  const store = createMemoryWebhookSecrets()
  await store.prepare('old')
  await store.bind('id', 'old', null)

  vi.advanceTimersByTime(60_000)
  await store.prepare('new')
  await store.bind('id', 'new', null)
  expect(await store.forSubscription('id')).toEqual(['new', 'old'])

  vi.advanceTimersByTime(299_999)
  expect(await store.forSubscription('id')).toEqual(['new', 'old'])

  vi.advanceTimersByTime(1)
  expect(await store.forSubscription('id')).toEqual(['new'])
})

function fixture() {
  const records = new Map<string, string>()
  const list = vi.fn(async (prefix: string) =>
    Array.from(records).filter(([key]) => key.startsWith(prefix)),
  )
  // Sequential clock tests only. Real transaction semantics are tested in workerd.
  const storage: TransactionalStorage = {
    transaction: (run) =>
      run({
        get: async (key) => records.get(key),
        put: async (key, value) => {
          records.set(key, value)
        },
        delete: async (key) => records.delete(key),
        list,
      }),
  }
  return { storage, records, list }
}

it('期限に達した仮登録は、保存先に残っていても検証候補から外す', async () => {
  vi.useFakeTimers()
  const { storage, records } = fixture()
  const secrets = createWebhookSecrets({ storage, pendingTtlMs: 1000 })
  await secrets.prepare('first')
  vi.advanceTimersByTime(999)
  expect(Array.from(await secrets.pending())).toEqual(['first'])
  await secrets.prepare('second')
  vi.advanceTimersByTime(1)
  expect(Array.from(await secrets.pending())).toEqual(['second'])
  expect(records.size).toBe(2)
})

it('通常配信では仮登録を走査せず、同じ鍵の再登録でも旧鍵の期限を延ばさない', async () => {
  vi.useFakeTimers()
  const { storage, list, records } = fixture()
  const secrets = createWebhookSecrets({ storage })
  for (const key of ['old', 'new']) {
    await secrets.prepare(key)
    await secrets.bind('id', key, null)
  }
  vi.advanceTimersByTime(299_999)
  await secrets.prepare('new')
  await secrets.bind('id', 'new', null)
  expect(await secrets.forSubscription('id')).toEqual(['new', 'old'])
  vi.advanceTimersByTime(1)
  expect(await secrets.forSubscription('id')).toEqual(['new'])
  expect(records.get('subscription:id')).not.toContain('"old"')
  expect(list).not.toHaveBeenCalled()
})

it('メモリ版も期限切れの仮登録を検証候補から外す', async () => {
  vi.useFakeTimers()
  const store = createMemoryWebhookSecrets({ pendingTtlMs: 1000 })
  await store.prepare('a')
  vi.advanceTimersByTime(1000)
  expect([...(await store.pending())]).toEqual([])
})

const hour = 3_600_000
const late = 600_000
const inOneHour = () => new Date(Date.now() + hour).toISOString()

it('購読が終わって再送の猶予も過ぎた鍵は、保存先に残っていても返さない', async () => {
  vi.useFakeTimers()
  const { storage, records } = fixture()
  const secrets = createWebhookSecrets({ storage })
  await secrets.bind('id', 'old', inOneHour())
  vi.advanceTimersByTime(hour + late - 1)
  expect(await secrets.forSubscription('id')).toEqual(['old'])
  vi.advanceTimersByTime(1)
  expect(await secrets.forSubscription('id')).toBeUndefined()
  expect(records.size).toBe(1)

  await secrets.bind('id', 'new', inOneHour())
  expect(await secrets.forSubscription('id')).toEqual(['new'])
})

it.each(['new', 'old'])('更新すると鍵の期限も延びる（更新後の鍵: %s）', async (key) => {
  vi.useFakeTimers()
  const secrets = createMemoryWebhookSecrets()
  await secrets.bind('id', 'old', inOneHour())
  vi.advanceTimersByTime(hour)
  await secrets.bind('id', key, inOneHour())
  vi.advanceTimersByTime(hour)
  expect(await secrets.forSubscription('id')).toEqual([key])
})

it('使い終わった鍵はメモリに溜まらず、期限なしの鍵は残る', async () => {
  vi.useFakeTimers()
  const storage = new MemoryStorage()
  const secrets = createWebhookSecrets({ storage })
  const ids = () => storage.transaction(async (tx) => Array.from(await tx.list(''), ([key]) => key))
  await secrets.bind('forever', 'key', null)
  for (const id of ['a', 'b', 'c']) await secrets.bind(id, 'key', inOneHour())
  await secrets.prepare('abandoned')

  vi.advanceTimersByTime(hour + late)
  await secrets.bind('d', 'key', inOneHour())
  expect(await ids()).toEqual(['subscription:forever', 'subscription:d'])
})
