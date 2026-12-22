import { env } from 'cloudflare:workers'
import { evictDurableObject, runInDurableObject } from 'cloudflare:test'
import { createWebhookSecrets } from '@mcp-events-bridge/pipe'
import { afterEach, expect, it, vi } from 'vitest'

import { adapt } from '../app/storage'

afterEach(() => {
  vi.useRealTimers()
})

async function preparePair(name: string) {
  const stub = env.BRIDGES.getByName(name)
  await runInDurableObject(stub, async (_, ctx) => {
    const storage = adapt(ctx.storage)
    const a = createWebhookSecrets({ storage })
    const b = createWebhookSecrets({ storage })
    await Promise.all([a.prepare('alpha'), b.prepare('beta')])
  })
  return stub
}

it('prepare: 鍵の値を名前に含めず別々のハッシュキーで保存する', async () => {
  const stub = await preparePair('hashed')
  const keys = await runInDurableObject(stub, async (_, ctx) =>
    Array.from((await ctx.storage.list({ prefix: 'pending:' })).keys()),
  )
  expect(keys).toEqual([
    expect.stringMatching(/^pending:[0-9a-f]{64}$/),
    expect.stringMatching(/^pending:[0-9a-f]{64}$/),
  ])
})

it('pending: 並列で仮登録した両方の鍵を取得できる', async () => {
  const stub = await preparePair('parallel')
  await runInDurableObject(stub, async (_, ctx) => {
    const secrets = createWebhookSecrets({ storage: adapt(ctx.storage) })
    expect(Array.from(await secrets.pending()).sort()).toEqual(['alpha', 'beta'])
  })
})

it('bind と discard: 別の仮登録を並列処理しても残らない', async () => {
  const stub = await preparePair('discard')
  await runInDurableObject(stub, async (_, ctx) => {
    const storage = adapt(ctx.storage)
    const a = createWebhookSecrets({ storage })
    const b = createWebhookSecrets({ storage })
    await Promise.all([a.bind('one', 'alpha', null), b.discard('beta')])
    expect(Array.from(await a.pending())).toEqual([])
  })
})

async function bindKey(name: string) {
  const stub = env.BRIDGES.getByName(name)
  await runInDurableObject(stub, async (_, ctx) => {
    const secrets = createWebhookSecrets({ storage: adapt(ctx.storage) })
    await secrets.prepare('alpha')
    await secrets.bind('one', 'alpha', null)
  })
  return stub
}

it('forSubscription: 退避後も購読 ID で鍵を取得できる', async () => {
  const stub = await bindKey('eviction')
  await evictDurableObject(stub)
  await runInDurableObject(stub, async (_, ctx) => {
    const secrets = createWebhookSecrets({ storage: adapt(ctx.storage) })
    expect(await secrets.forSubscription('one')).toEqual(['alpha'])
  })
})

it('bind: 更新後も旧鍵で検証できる', async () => {
  const stub = await bindKey('rotation')
  await runInDurableObject(stub, async (_, ctx) => {
    const secrets = createWebhookSecrets({ storage: adapt(ctx.storage) })
    await secrets.prepare('next')
    await secrets.bind('one', 'next', null)
    expect(await secrets.forSubscription('one')).toEqual(['next', 'alpha'])
  })
})

it('delete: 削除した購読の鍵は取得できない', async () => {
  const stub = await bindKey('delete')
  await runInDurableObject(stub, async (_, ctx) => {
    const secrets = createWebhookSecrets({ storage: adapt(ctx.storage) })
    await secrets.delete('one')
    expect(await secrets.forSubscription('one')).toBeUndefined()
  })
})

it('紐付け途中の例外で購読鍵の書き込みもロールバックする', async () => {
  const stub = env.BRIDGES.getByName('rollback')
  await runInDurableObject(stub, async (_, ctx) => {
    const storage = adapt(ctx.storage)
    const secrets = createWebhookSecrets({ storage })
    await secrets.prepare('pending')
    const failing = createWebhookSecrets({
      storage: {
        transaction: (run) =>
          storage.transaction((tx) =>
            run({
              ...tx,
              async delete(key) {
                await tx.delete(key)
                throw new Error('interrupted')
              },
            }),
          ),
      },
    })
    await expect(failing.bind('one', 'pending', null)).rejects.toThrow('interrupted')
    expect(await secrets.forSubscription('one')).toBeUndefined()
    expect(Array.from(await secrets.pending())).toEqual(['pending'])
  })
})

it('期限切れの鍵だけを、次の購読のときに保存先から消す', async () => {
  const stub = env.BRIDGES.getByName('expiry')
  await runInDurableObject(stub, async (_, ctx) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const start = Date.now()
    const until = (minutes: number) => new Date(start + minutes * 60_000).toISOString()
    const secrets = createWebhookSecrets({ storage: adapt(ctx.storage) })
    await secrets.bind('ended', 'a', until(10))
    await secrets.bind('renewed', 'b', until(10))
    await secrets.bind('renewed', 'c', until(60))
    await secrets.bind('forever', 'd', null)

    vi.setSystemTime(start + 21 * 60_000)
    await secrets.bind('new', 'e', until(60))

    const keys = Array.from((await ctx.storage.list()).keys())
    expect(keys.filter((key) => key.startsWith('subscription:'))).toEqual([
      'subscription:forever',
      'subscription:new',
      'subscription:renewed',
    ])
    expect(keys.filter((key) => key.startsWith('expires:'))).toHaveLength(2)
  })
})
