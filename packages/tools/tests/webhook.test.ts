import { describe, expect, it, vi } from 'vitest'
import { createWebhookRouter, createWebhookSender, type WebhookReceiver } from '../src/index'

// Each table keeps one row per distinct behaviour. Rows that would take the same branch
// with the same answer are left out; the comment on each table says which.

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

describe('createWebhookRouter: which pattern matches which URL', () => {
  const patterns = { exact: 'pipe.invalid', wildcard: '*.pipe.invalid', label: ':id.pipe.invalid' }
  // url, then whether exact / wildcard / label match. One host per depth in front of
  // pipe.invalid, a look-alike suffix, and a string that is not a URL. Case is in the
  // captures table; port and scheme are URLPattern's own behaviour.
  const table = [
    ['https://pipe.invalid/hooks', true, false, false],
    ['https://a.pipe.invalid/hooks', false, true, true],
    ['https://a.b.pipe.invalid/hooks', false, true, false],
    ['https://xpipe.invalid/hooks', false, false, false],
    ['not a url', false, false, false],
  ] as const

  it.each(table)('%s', (url, exact, wildcard, label) => {
    const expected = { exact, wildcard, label }
    for (const [kind, hostname] of Object.entries(patterns)) {
      const router = createWebhookRouter()
      const receiver = echo()
      router.attach(hostname, receiver)
      expect(router.route(url)?.receiver === receiver, `${kind} ${hostname}`).toBe(
        expected[kind as keyof typeof expected],
      )
    }
  })
})

describe('createWebhookRouter: what a match captures', () => {
  // pattern, url → params. Several named labels take the same path as one.
  const table = [
    ['pipe.invalid', 'https://pipe.invalid/hooks', {}],
    ['*.pipe.invalid', 'https://a.b.pipe.invalid/hooks', { 0: 'a.b' }],
    [':id.pipe.invalid', 'https://abc.pipe.invalid/hooks', { id: 'abc' }],
    [':id.pipe.invalid', 'https://ABC.pipe.invalid/hooks', { id: 'abc' }],
    // The optional label is left out, so URLPattern reports it as undefined.
    ['{:id.}?pipe.invalid', 'https://pipe.invalid/hooks', {}],
  ] as const

  it.each(table)('%s, %s → %o', (hostname, url, params) => {
    const router = createWebhookRouter()
    router.attach(hostname, echo())
    expect(router.route(url)?.params).toStrictEqual(params)
  })
})

describe('createWebhookRouter: attach order and lifetime', () => {
  it('先につないだ受け口が勝ち、当たらなければ次の受け口へ進む', () => {
    const router = createWebhookRouter()
    const label = echo()
    const wildcard = echo()
    router.attach(':id.pipe.invalid', label)
    router.attach('*.pipe.invalid', wildcard)
    expect(router.route('https://a.pipe.invalid/hooks')?.receiver).toBe(label)
    expect(router.route('https://a.b.pipe.invalid/hooks')?.receiver).toBe(wildcard)
  })

  // second pattern → whether attaching it beside '*.pipe.invalid' throws. Once the first is
  // detached nothing is left to clash with, which the lifetime test below covers.
  it.each([
    ['*.pipe.invalid', true],
    ['*.PIPE.invalid', true],
    [':id.pipe.invalid', false],
  ] as const)('2 つ目に %s をつなぐ → エラー %s', (second, throws) => {
    const router = createWebhookRouter()
    router.attach('*.pipe.invalid', echo())
    const attach = () => router.attach(second, echo())
    if (throws) expect(attach).toThrow('already has a webhook receiver')
    else expect(attach).not.toThrow()
  })

  it('外すと当たらなくなり、同じパターンをつなぎ直せる。古い detach は新しい受け口を外さない', () => {
    const router = createWebhookRouter()
    const detach = router.attach('pipe.invalid', echo())
    detach()
    expect(router.route('https://pipe.invalid/hooks')).toBeUndefined()
    const next = echo()
    router.attach('pipe.invalid', next)
    detach()
    expect(router.route('https://pipe.invalid/hooks')?.receiver).toBe(next)
  })
})

describe('createWebhookSender: where a POST goes', () => {
  // z3 showed four outcomes that never overlap: whether the router routes the URL, then
  // whether the receiver throws (routed) or a passthrough is given (not routed). Why a URL is
  // not routed (no match, never attached, detached) is the router's concern, tested above.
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
