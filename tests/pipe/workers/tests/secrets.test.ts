import { env } from 'cloudflare:workers'
import { evictDurableObject, runInDurableObject } from 'cloudflare:test'
import { createWebhookSecrets } from '@mcp-events-bridge/pipe'
import { expect, it } from 'vitest'

import { adapt } from '../app/storage'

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
    await Promise.all([a.bind('one', 'alpha'), b.discard('beta')])
    expect(Array.from(await a.pending())).toEqual([])
  })
})

async function bindKey(name: string) {
  const stub = env.BRIDGES.getByName(name)
  await runInDurableObject(stub, async (_, ctx) => {
    const secrets = createWebhookSecrets({ storage: adapt(ctx.storage) })
    await secrets.prepare('alpha')
    await secrets.bind('one', 'alpha')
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
    await secrets.bind('one', 'next')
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
    await expect(failing.bind('one', 'pending')).rejects.toThrow('interrupted')
    expect(await secrets.forSubscription('one')).toBeUndefined()
    expect(Array.from(await secrets.pending())).toEqual(['pending'])
  })
})
