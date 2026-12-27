import { expect, it } from 'vitest'
import { createWebhookApp, destination, target, url, auth } from '../app/webhook'

async function signedEvent() {
  const { createServer, requests, accepted, receive } = createWebhookApp()
  const { pipe, todo, events } = createServer()
  await pipe(auth('a')).subscribeWebhook(target, destination)
  await todo.emit({ data: { owner: 'a' } })
  await events.settled()
  const { headers, body } = requests.at(-1)!
  const post = (text: string) => new Request(url, { method: 'POST', headers, body: text })
  return { accepted, receive, post, body }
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
