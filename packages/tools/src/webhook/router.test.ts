import { describe, expect, it, vi } from 'vitest'
import { createWebhookRouter, type WebhookReceiver } from './router'

// Each table keeps one row per distinct behaviour. Rows that would take the same branch
// with the same answer are left out; the comment on each table says which.

const newReceiver = () => vi.fn<WebhookReceiver>()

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
      const receiver = newReceiver()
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
    router.attach(hostname, newReceiver())
    expect(router.route(url)?.params).toStrictEqual(params)
  })
})

describe('createWebhookRouter: attach order and lifetime', () => {
  it('先につないだ受け口が勝ち、当たらなければ次の受け口へ進む', () => {
    const router = createWebhookRouter()
    const label = newReceiver()
    const wildcard = newReceiver()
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
    router.attach('*.pipe.invalid', newReceiver())
    const attach = () => router.attach(second, newReceiver())
    if (throws) expect(attach).toThrow('already has a webhook receiver')
    else expect(attach).not.toThrow()
  })

  it('外すと当たらなくなり、同じパターンをつなぎ直せる。古い detach は新しい受け口を外さない', () => {
    const router = createWebhookRouter()
    const detach = router.attach('pipe.invalid', newReceiver())
    detach()
    expect(router.route('https://pipe.invalid/hooks')).toBeUndefined()
    const next = newReceiver()
    router.attach('pipe.invalid', next)
    detach()
    expect(router.route('https://pipe.invalid/hooks')?.receiver).toBe(next)
  })
})
