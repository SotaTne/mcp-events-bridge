import { expect, it, vi } from 'vitest'
import { createWebhookSender } from './delivery'

const url = 'https://pipe.invalid/hooks'
const post = {
  url,
  headers: { 'webhook-id': 'msg_1' },
  body: '{}',
  signal: new AbortController().signal,
  trusted: false,
}
it('指定 URL だけをローカルで処理し、外部 URL は元の送信処理に委ねる', async () => {
  const fallback = vi.fn(async () => ({ status: 202, body: '' }))
  const receive = vi.fn(async (request: Request) => new Response(await request.text()))
  const send = createWebhookSender(url, receive, fallback)
  expect(await send(post)).toEqual({ status: 200, body: post.body })
  expect(fallback).not.toHaveBeenCalled()
  const request = receive.mock.calls[0]![0]
  expect(request.method).toBe('POST')
  expect(request.headers.get('webhook-id')).toBe('msg_1')
  const external = { ...post, url: url + '/other' }
  expect(await send(external)).toEqual({ status: 202, body: '' })
  expect(fallback).toHaveBeenCalledExactlyOnceWith(external)
  expect(receive).toHaveBeenCalledOnce()
})

it('外部送信を構成しない場合は他の URL への配信を拒否する', async () => {
  const receive = vi.fn()
  const send = createWebhookSender(url, receive)
  expect(await send({ ...post, url: url + '?other' })).toEqual({ error: 'connection_refused' })
  expect(receive).not.toHaveBeenCalled()
})
