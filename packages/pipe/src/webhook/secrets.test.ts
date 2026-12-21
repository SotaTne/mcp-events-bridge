import { expect, it, vi, afterEach } from 'vitest'
import { createMemoryWebhookSecrets } from './secrets'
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
