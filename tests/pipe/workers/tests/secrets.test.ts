import { env } from 'cloudflare:workers'
import { evictDurableObject, runInDurableObject } from 'cloudflare:test'
import { createWebhookSecrets, type TransactionalStorage } from '@mcp-events-bridge/pipe'
import { expect, it } from 'vitest'

function adapt(db: DurableObjectStorage): TransactionalStorage {
  return {
    transaction: (run) =>
      db.transaction((tx) =>
        run({
          get: (key) => tx.get<string>(key),
          put: (key, value) => tx.put(key, value),
          delete: (key) => tx.delete(key),
          list: (prefix) => tx.list<string>({ prefix }),
        }),
      ),
  }
}

it('並列の仮登録を別々のキーに保存し、退避後も購読 ID で鍵を取得できる', async () => {
  const stub = env.BRIDGES.getByName('secrets')
  await runInDurableObject(stub, async (_, ctx) => {
    const storage = adapt(ctx.storage)
    const a = createWebhookSecrets({ storage })
    const b = createWebhookSecrets({ storage })
    await Promise.all([a.prepare('alpha'), b.prepare('beta')])
    const keys = await ctx.storage.list({ prefix: 'pending:' })
    expect(keys.size).toBe(2)
    for (const key of keys.keys()) expect(key).toMatch(/^pending:[0-9a-f]{64}$/)
    expect(Array.from(await b.pending()).sort()).toEqual(['alpha', 'beta'])
    await Promise.all([a.bind('one', 'alpha'), b.discard('beta')])
    expect(Array.from(await a.pending())).toEqual([])
  })
  await evictDurableObject(stub)
  await runInDurableObject(stub, async (_, ctx) => {
    const secrets = createWebhookSecrets({ storage: adapt(ctx.storage) })
    expect(await secrets.forSubscription('one')).toEqual(['alpha'])
    await secrets.prepare('next')
    await secrets.bind('one', 'next')
    expect(await secrets.forSubscription('one')).toEqual(['next', 'alpha'])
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
