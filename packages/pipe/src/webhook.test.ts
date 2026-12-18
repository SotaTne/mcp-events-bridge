import { afterEach, expect, it, vi } from 'vitest'
import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { createWebhookReceiver } from './webhook'

afterEach(() => {
  vi.restoreAllMocks()
})

it.each([
  'http://example.org/hooks',
  'https://user:pass@example.org/hooks',
  'https://example.org/hooks?secret=x',
  'https://example.org/hooks#id',
])('受信先として使えない URL を拒否する %s', (url) => {
  expect(() => createWebhookReceiver(url)).toThrow(TypeError)
})

it('末尾のスラッシュを正規化し、登録されたパスだけを SDK に転送する', async () => {
  const id = '12345678-1234-4234-8234-123456789abc'
  vi.spyOn(crypto, 'randomUUID').mockReturnValue(id)
  const response = new Response('challenge')
  const handle = vi.fn(async () => response)
  vi.spyOn(EventsClientExtension.prototype, 'createWebhookHandler').mockReturnValue(handle)
  const webhook = createWebhookReceiver('https://example.org/hooks/')
  const route = webhook.open()
  const request = new Request('https://example.org/hooks/' + id, { method: 'POST' })
  expect((await webhook.handle(new Request(request.url + '/extra'))).status).toBe(404)
  expect(await webhook.handle(request)).toBe(response)
  route.remove()
  expect((await webhook.handle(request)).status).toBe(404)
  expect(handle).toHaveBeenCalledExactlyOnceWith(request)
})
