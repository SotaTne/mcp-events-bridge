import { describe, expect, it, vi } from 'vitest'
import { createWebhookRouter, type WebhookReceiver } from './router'
import { createWebhookSender } from './sender'

const post = (url: string) => ({
  url,
  headers: { 'webhook-id': 'msg_1' },
  body: '{}',
  signal: new AbortController().signal,
  trusted: false,
})
const echo = () =>
  vi.fn<WebhookReceiver>(
    async (request) => new Response(`${request.method} ${request.url} ${await request.text()}`),
  )

describe('createWebhookSender: where a POST goes', () => {
  // z3 showed four outcomes that never overlap: whether the router routes the URL, then
  // whether the receiver throws (routed) or a passthrough is given (not routed). Why a URL is
  // not routed (no match, never attached, detached) is the router's concern, tested there.
  const table = [
    ['receiver', true, false, true],
    ['rejects', true, true, true],
    ['passthrough', false, false, true],
    ['refused', false, false, false],
  ] as const

  it.each(table)('%s', async (outcome, routed, receiverThrows, withPassthrough) => {
    const failure = new Error('receiver failed')
    const receiver = receiverThrows ? vi.fn<WebhookReceiver>().mockRejectedValue(failure) : echo()
    const router = createWebhookRouter()
    router.attach('*.pipe.invalid', receiver)
    const passthrough = vi.fn(async () => ({ status: 202, body: 'sent' }))
    const send = createWebhookSender(withPassthrough ? { router, passthrough } : { router })
    const request = post(routed ? 'https://u1.pipe.invalid/hooks' : 'https://example.com/hooks')
    const result = send(request)

    if (outcome === 'rejects') await expect(result).rejects.toBe(failure)
    else
      expect(await result).toEqual(
        {
          receiver: { status: 200, body: `POST ${request.url} {}` },
          passthrough: { status: 202, body: 'sent' },
          refused: { error: 'connection_refused' },
        }[outcome],
      )
    expect(receiver).toHaveBeenCalledTimes(routed ? 1 : 0)
    if (outcome === 'passthrough') expect(passthrough).toHaveBeenCalledExactlyOnceWith(request)
    else expect(passthrough).not.toHaveBeenCalled()
  })

  it('受け口には元の URL、ヘッダー、本文、中断の合図と、当たった値を渡す', async () => {
    const router = createWebhookRouter()
    const receiver = echo()
    router.attach(':id.pipe.invalid', receiver)
    const abortController = new AbortController()
    const url = 'https://u1.pipe.invalid/a?b=c'
    await createWebhookSender({ router })({ ...post(url), signal: abortController.signal })
    const [request, hostMatch] = receiver.mock.calls[0]!
    expect(request.url).toBe(url)
    expect(request.headers.get('webhook-id')).toBe('msg_1')
    expect(hostMatch).toStrictEqual({ params: { id: 'u1' } })
    abortController.abort()
    expect(request.signal.aborted).toBe(true)
  })
})
