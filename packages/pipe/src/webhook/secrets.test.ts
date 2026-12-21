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

it('鍵の更新後は猶予期間が過ぎると旧鍵を返さない', async () => {
  vi.useFakeTimers()
  const store = createMemoryWebhookSecrets()
  for (const key of ['old', 'new']) {
    await store.prepare(key)
    await store.bind('id', key)
  }
  expect(await store.forSubscription('id')).toEqual(['new', 'old'])
  vi.advanceTimersByTime(300000)
  expect(await store.forSubscription('id')).toEqual(['new'])
})
