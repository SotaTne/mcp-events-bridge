import { createWebhookHandler } from '@mcp-events-bridge/pipe'
import { expect, it, vi } from 'vitest'
import { createWebhookApp, target, url, auth } from '../app/webhook'

async function signedEvent() {
  const { worker, secrets, requests, accepted, receive } = createWebhookApp()
  const { pipe, todo, events } = worker()
  await pipe(auth('a')).webhook(target, { url, secrets })
  await todo.emit({ data: { owner: 'a' } })
  await events.settled()
  const { headers, body } = requests.at(-1)!
  const post = (text: string) => new Request(url, { method: 'POST', headers, body: text })
  return { secrets, accepted, receive, post, body }
}

it('受信: 本文が改変されていれば 401 を返す', async () => {
  const { receive, post, body } = await signedEvent()
  expect((await receive(post(body + ' '))).status).toBe(401)
})

it('受信: 改変されたイベントを受理しない', async () => {
  const { receive, post, body, accepted } = await signedEvent()
  await receive(post(body + ' '))
  expect(accepted).toHaveLength(1)
})

it('受信: 保存に失敗したら再試行せずエラーを伝える', async () => {
  const { secrets, post, body } = await signedEvent()
  const failure = new Error('write failed')
  const write = vi.fn(async () => {
    throw failure
  })
  await expect(createWebhookHandler(secrets, write)(post(body))).rejects.toBe(failure)
  expect(write).toHaveBeenCalledOnce()
})
