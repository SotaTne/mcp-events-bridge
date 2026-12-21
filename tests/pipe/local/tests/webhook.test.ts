import { WebhookBindError } from '@mcp-events-bridge/pipe'
import { EventsError } from '@modelcontextprotocol/server/ext/events'
import { expect, it, vi } from 'vitest'
import { createWebhookApp, target, url, auth } from '../app/webhook'

async function subscribePair() {
  const app = createWebhookApp()
  const { pipe } = app.worker()
  const options = { url, secrets: app.secrets }
  const [a, b] = await Promise.all([
    pipe(auth('a')).webhook(target, options),
    pipe(auth('b')).webhook(target, options),
  ])
  return { ...app, a, b }
}

it('webhook: 同じ URL でも利用者ごとに別の購読 ID を発行する', async () => {
  const { a, b } = await subscribePair()
  expect(a.id).not.toBe(b.id)
})

it('webhook: 各購読で一度ずつ受信先を検証する', async () => {
  const { requests } = await subscribePair()
  expect(requests).toHaveLength(2)
})

it('webhook: 並列購読の成立後に仮登録を残さない', async () => {
  const { secrets } = await subscribePair()
  expect(Array.from(await secrets.pending())).toEqual([])
})

it('webhook: 検証チャレンジをイベントとして渡さない', async () => {
  const { accepted } = await subscribePair()
  expect(accepted).toEqual([])
})

it('webhook: 別インスタンスから本人宛の購読だけに配信する', async () => {
  const { worker, b, accepted } = await subscribePair()
  const { todo, events } = worker()
  await todo.emit({ data: { owner: 'b' } })
  await events.settled()
  expect(accepted).toMatchObject([
    { kind: 'event', subscriptionId: b.id, event: { name: target.name, data: { owner: 'b' } } },
  ])
})

it('unsubscribeWebhook: 指定した利用者の購読だけを削除する', async () => {
  const { worker, store, a, b } = await subscribePair()
  await worker().pipe(auth('b')).unsubscribeWebhook(target, url)
  expect(await store.get(b.id)).toBeUndefined()
  expect(await store.get(a.id)).toBeDefined()
})

async function renew() {
  const app = createWebhookApp()
  const { pipe, todo, events } = app.worker()
  const client = pipe(auth('a'))
  const options = { url, secrets: app.secrets }
  const first = await client.webhook(target, options)
  const old = await app.secrets.forSubscription(first.id)
  const next = await client.webhook({ ...target, cursor: first.cursor }, options)
  return { ...app, todo, events, first, next, old }
}

it('webhook: 更新時に購読 ID を維持する', async () => {
  const { first, next } = await renew()
  expect(next.id).toBe(first.id)
})

it('webhook: 更新時に旧鍵を残して新しい鍵を優先する', async () => {
  const { next, old, secrets } = await renew()
  const keys = await secrets.forSubscription(next.id)
  expect(keys).toEqual([expect.any(String), old?.[0]])
  expect(keys?.[0]).not.toBe(old?.[0])
})

async function terminate() {
  const app = await renew()
  await app.todo.terminate(new EventsError('forbidden', 'revoked'), { subscriptionId: app.next.id })
  await app.events.settled()
  return app
}

it('terminate: 更新後の署名付き終了通知を受け取る', async () => {
  const { accepted, next } = await terminate()
  expect(accepted).toMatchObject([{ kind: 'terminated', subscriptionId: next.id }])
})

it('terminate: サーバーの購読を削除する', async () => {
  const { store, next } = await terminate()
  expect(await store.get(next.id)).toBeUndefined()
})

it('webhook: 受信先の検証失敗時は仮登録を破棄する', async () => {
  const { worker, secrets } = createWebhookApp()
  await expect(
    worker().pipe(auth('a')).webhook(target, { url: 'https://unattached.invalid/hooks', secrets }),
  ).rejects.toThrow()
  expect(Array.from(await secrets.pending())).toEqual([])
})

it('bind: 保存失敗時にサーバーで成立した購読 ID と原因を呼び出し元に返す', async () => {
  const { worker, secrets, store } = createWebhookApp()
  const failure = new Error('storage unavailable')
  const bind = vi.spyOn(secrets, 'bind').mockRejectedValueOnce(failure)
  const result = worker().pipe(auth('a')).webhook(target, { url, secrets })
  await expect(result).rejects.toBeInstanceOf(WebhookBindError)
  const id = bind.mock.calls[0]![0]
  await expect(result).rejects.toMatchObject({ subscriptionId: id, cause: failure })
  expect(await store.get(id)).toBeDefined()
})

it('bind: 保存失敗後に未確定の鍵を残さない', async () => {
  const { worker, secrets } = createWebhookApp()
  vi.spyOn(secrets, 'bind').mockRejectedValueOnce(new Error('storage unavailable'))
  await expect(worker().pipe(auth('a')).webhook(target, { url, secrets })).rejects.toBeInstanceOf(
    WebhookBindError,
  )
  expect(Array.from(await secrets.pending())).toEqual([])
})

it('discard: 後処理も失敗した場合は購読エラーと後処理エラーを両方保持する', async () => {
  const { worker, secrets } = createWebhookApp()
  const cleanup = new Error('cleanup failed')
  vi.spyOn(secrets, 'bind').mockRejectedValueOnce(new Error('write failed'))
  vi.spyOn(secrets, 'discard').mockRejectedValueOnce(cleanup)
  await expect(worker().pipe(auth('a')).webhook(target, { url, secrets })).rejects.toMatchObject({
    errors: [expect.any(WebhookBindError), cleanup],
  })
})
