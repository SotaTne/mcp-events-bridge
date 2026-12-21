import { localFactory } from './fixture'
import {
  EventsExtension,
  EventsError,
  InMemoryWebhookSubscriptionStore,
} from '@modelcontextprotocol/server/ext/events'
import { it, expect, vi } from 'vitest'
import { z } from 'zod/v4'
import {
  createWebhookHandler,
  createWebhookSender,
  createMemoryWebhookSecrets,
  type VerifiedDelivery,
} from '@mcp-events-bridge/pipe'

const url = 'https://pipe.invalid/hooks'
const target = { name: 'todo.created', arguments: { project: '仕事' } }
const auth = (id: string) => ({ clientId: 'muse', token: 'test', scopes: [], extra: { id } })

function setup() {
  const secrets = createMemoryWebhookSecrets()
  const accepted: VerifiedDelivery[] = []
  const receive = createWebhookHandler(secrets, (delivery) => {
    accepted.push(delivery)
  })
  const sender = vi.fn(createWebhookSender(url, receive))
  const store = new InMemoryWebhookSubscriptionStore()
  function worker() {
    const events = new EventsExtension({
      webhookSender: sender,
      webhookTtlMs: 600000,
      webhookStore: store,
      webhookRetryDelaysMs: [],
      getPrincipal: (ctx) => {
        const id = ctx.http?.authInfo?.extra?.id
        return typeof id === 'string' ? id : null
      },
    })
    const todo = events.registerEvent(target.name, {
      emitOnly: true,
      replay: false,
      inputSchema: z.object({ project: z.string().meta({ 'x-mcp-header': 'Project' }) }),
      payloadSchema: z.object({ owner: z.string() }),
      match: (ctx, e) => ctx.principal === e.data.owner,
    })
    return { events, todo, pipe: localFactory(events) }
  }
  return { worker, secrets, accepted, sender, store, receive }
}

it('1 つの URL で複数の購読を識別し、クライアント終了後も別インスタンスから配信できる', async () => {
  const { worker, secrets, accepted, sender, store } = setup()
  const { pipe } = worker()
  const [a, b] = await Promise.all([
    pipe(auth('a')).webhook(target, { url, secrets }),
    pipe(auth('b')).webhook(target, { url, secrets }),
  ])
  expect(a.id).not.toBe(b.id)
  expect(sender).toHaveBeenCalledTimes(2)
  expect([...(await secrets.pending())]).toEqual([])
  expect(accepted).toEqual([])
  const { events, todo, pipe: other } = worker()
  await todo.emit({ data: { owner: 'b' } })
  await events.settled()
  expect(accepted).toMatchObject([
    { kind: 'event', subscriptionId: b.id, event: { name: target.name, data: { owner: 'b' } } },
  ])
  await other(auth('b')).unsubscribeWebhook(target, url)
  expect(await store.get(b.id)).toBeUndefined()
  expect(await store.get(a.id)).toBeDefined()
  await secrets.delete(b.id)
  await other(auth('a')).unsubscribeWebhook(target, url)
})

it('更新時は同じ購読 ID に鍵を追加し、終了通知の署名も検証する', async () => {
  const { worker, secrets, accepted, store } = setup()
  const { events, todo, pipe } = worker()
  const a = await pipe(auth('a')).webhook(target, { url, secrets })
  const old = await secrets.forSubscription(a.id)
  const next = await pipe(auth('a')).webhook({ ...target, cursor: a.cursor }, { url, secrets })
  expect(next.id).toBe(a.id)
  const keys = await secrets.forSubscription(a.id)
  expect(keys).toHaveLength(2)
  expect(keys?.[1]).toBe(old?.[0])
  expect(keys?.[0]).not.toBe(old?.[0])
  await todo.terminate(new EventsError('forbidden', 'revoked'), { subscriptionId: a.id })
  await events.settled()
  expect(await store.get(a.id)).toBeUndefined()
  expect(accepted).toMatchObject([{ kind: 'terminated', subscriptionId: a.id }])
})

it('受信できない URL への購読は失敗し、仮登録した鍵を残さない', async () => {
  const { worker, secrets, accepted } = setup()
  const { pipe } = worker()
  await expect(pipe(auth('a')).webhook(target, { url: url + '/other', secrets })).rejects.toThrow()
  expect([...(await secrets.pending())]).toEqual([])
  expect(accepted).toEqual([])
})

it('署名の不正なイベントは処理せず、受信処理の失敗も成功応答にしない', async () => {
  const { worker, secrets, sender, accepted, receive } = setup()
  const { pipe, todo, events } = worker()
  await pipe(auth('a')).webhook(target, { url, secrets })
  await todo.emit({ data: { owner: 'a' } })
  await events.settled()
  const [{ headers, body }] = sender.mock.calls.at(-1)!
  const post = (text: string) => new Request(url, { method: 'POST', headers, body: text })
  expect((await receive(post(body + ' '))).status).toBe(401)
  expect(accepted).toHaveLength(1)
  const failure = new Error('write failed')
  const write = vi.fn(async () => {
    throw failure
  })
  await expect(createWebhookHandler(secrets, write)(post(body))).rejects.toBe(failure)
  expect(write).toHaveBeenCalledOnce()
  await pipe(auth('a')).unsubscribeWebhook(target, url)
})
