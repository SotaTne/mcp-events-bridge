import { generateWebhookSecret } from '@modelcontextprotocol/client/ext/events'
import { EventsError } from '@modelcontextprotocol/server/ext/events'
import { expect, it } from 'vitest'
import { createWebhookApp, destination, target, url, auth } from '../app/webhook'

async function subscribePair() {
  const app = createWebhookApp()
  const { pipe } = app.createServer()
  const [a, b] = await Promise.all([
    pipe(auth('a')).subscribeWebhook(target, destination),
    pipe(auth('b')).subscribeWebhook(target, destination),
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

it('webhook: 検証チャレンジをイベントとして渡さない', async () => {
  const { accepted } = await subscribePair()
  expect(accepted).toEqual([])
})

it('webhook: 別インスタンスから本人宛の購読だけに配信する', async () => {
  const { createServer, b, accepted } = await subscribePair()
  const { todo, events } = createServer()
  await todo.emit({ data: { owner: 'b' } })
  await events.settled()
  expect(accepted).toMatchObject([
    { kind: 'event', subscriptionId: b.id, event: { name: target.name, data: { owner: 'b' } } },
  ])
})

it('unsubscribeWebhook: 指定した利用者の購読だけを削除する', async () => {
  const { createServer, store, a, b } = await subscribePair()
  await createServer().pipe(auth('b')).unsubscribeWebhook(target, url)
  expect(await store.get(b.id)).toBeUndefined()
  expect(await store.get(a.id)).toBeDefined()
})

async function renew() {
  const app = createWebhookApp()
  const { pipe, todo, events } = app.createServer()
  const client = pipe(auth('a'))
  const first = await client.subscribeWebhook(target, destination)
  const next = await client.subscribeWebhook({ ...target, cursor: first.cursor }, destination)
  return { ...app, todo, events, first, next }
}

it('webhook: 更新時に購読 ID を維持する', async () => {
  const { first, next } = await renew()
  expect(next.id).toBe(first.id)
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

it('webhook: 受信先を検証できなければ購読に失敗する', async () => {
  const { createServer } = createWebhookApp()
  const unattached = { ...destination, url: 'https://unattached.invalid/hooks' }
  await expect(
    createServer().pipe(auth('a')).subscribeWebhook(target, unattached),
  ).rejects.toThrow()
})

it('webhook: 受信先と違う鍵で購読すると検証に失敗する', async () => {
  const { createServer } = createWebhookApp()
  const wrongKey = { url, secret: generateWebhookSecret() }
  await expect(createServer().pipe(auth('a')).subscribeWebhook(target, wrongKey)).rejects.toThrow()
})
