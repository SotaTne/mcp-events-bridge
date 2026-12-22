import { expect, it } from 'vitest'
import { auth, createWebhookApp, options, target } from '../app/webhook'

it('同一ホストの検証上限を超えた購読には SDK の再試行情報を返す', async () => {
  const { worker } = createWebhookApp()
  const { pipe } = worker()
  for (let i = 1; i <= 10; i++) {
    await pipe(auth(String(i))).webhook(target, options)
  }
  for (const user of ['11', '12']) {
    await expect(pipe(auth(user)).webhook(target, options)).rejects.toMatchObject({
      data: { limit: 'verification', retryAfterMs: expect.any(Number) },
    })
  }
})

it('同じ利用者が同じ URL の購読を更新するときはチャレンジを再送しない', async () => {
  const { worker, requests } = createWebhookApp()
  const client = worker().pipe(auth('a'))
  const grant = await client.webhook(target, options)
  await client.webhook({ ...target, cursor: grant.cursor }, options)
  expect(requests).toHaveLength(1)
})
