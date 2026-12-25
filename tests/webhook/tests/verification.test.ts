import { expect, it } from 'vitest'
import { auth, createWebhookApp, options, target } from '../app/webhook'

it('同一ホストの検証上限を超えた購読には SDK の再試行情報を返す', async () => {
  const { createServer } = createWebhookApp()
  const { pipe } = createServer()
  for (let i = 1; i <= 10; i++) {
    await pipe(auth(String(i))).subscribeWebhook(target, options)
  }
  for (const user of ['11', '12']) {
    await expect(pipe(auth(user)).subscribeWebhook(target, options)).rejects.toMatchObject({
      data: { limit: 'verification', retryAfterMs: expect.any(Number) },
    })
  }
})

it('同じ利用者が同じ URL の購読を更新するときはチャレンジを再送しない', async () => {
  const { createServer, requests } = createWebhookApp()
  const client = createServer().pipe(auth('a'))
  const grant = await client.subscribeWebhook(target, options)
  await client.subscribeWebhook({ ...target, cursor: grant.cursor }, options)
  expect(requests).toHaveLength(1)
})
