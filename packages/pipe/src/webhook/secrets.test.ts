import { expect, it, vi, afterEach } from 'vitest'
import { createMemoryWebhookSecrets, createWebhookSecrets } from './secrets'
import type { TransactionalStorage } from './storage'
afterEach(() => {
  vi.useRealTimers()
})

it('仮登録の破棄と購読への紐付けを別々に処理する', async () => {
  const store = createMemoryWebhookSecrets()
  await store.prepare('a')
  await store.prepare('b')
  expect(await store.forSubscription('id')).toBeUndefined()
  await store.bind('id', 'b')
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
  await store.bind('id', 'old')

  vi.advanceTimersByTime(60_000)
  await store.prepare('new')
  await store.bind('id', 'new')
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

it('期限に達した仮登録だけを検証候補と保存先から削除する', async () => {
  vi.useFakeTimers()
  const { storage, records } = fixture()
  const secrets = createWebhookSecrets({ storage, pendingTtlMs: 1000 })
  await secrets.prepare('first')
  vi.advanceTimersByTime(999)
  expect(Array.from(await secrets.pending())).toEqual(['first'])
  await secrets.prepare('second')
  vi.advanceTimersByTime(1)
  expect(Array.from(await secrets.pending())).toEqual(['second'])
  expect(records.size).toBe(1)
})

it('通常配信では仮登録を走査せず、同じ鍵の再登録でも旧鍵の期限を延ばさない', async () => {
  vi.useFakeTimers()
  const { storage, list, records } = fixture()
  const secrets = createWebhookSecrets({ storage })
  for (const key of ['old', 'new']) {
    await secrets.prepare(key)
    await secrets.bind('id', key)
  }
  vi.advanceTimersByTime(299_999)
  await secrets.prepare('new')
  await secrets.bind('id', 'new')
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
