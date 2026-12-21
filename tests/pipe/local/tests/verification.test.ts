import { expect, it } from 'vitest'
import { auth, createWebhookApp, target, url } from '../app/webhook'

it('同一ホストの検証上限を超えた購読には SDK の再試行情報を返す', async () => {
  const { worker, secrets } = createWebhookApp()
  const { pipe } = worker()
  for (let i = 1; i <= 10; i++) {
    await pipe(auth(String(i))).webhook(target, { url, secrets })
  }
  for (const user of ['11', '12']) {
    await expect(pipe(auth(user)).webhook(target, { url, secrets })).rejects.toMatchObject({
      data: { limit: 'verification', retryAfterMs: expect.any(Number) },
    })
  }
})

it('同じ利用者が同じ URL の購読を更新するときはチャレンジを再送しない', async () => {
  const { worker, secrets, requests } = createWebhookApp()
  const client = worker().pipe(auth('a'))
  const grant = await client.webhook(target, { url, secrets })
  await client.webhook({ ...target, cursor: grant.cursor }, { url, secrets })
  expect(requests).toHaveLength(1)
})
