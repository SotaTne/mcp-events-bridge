import { describe, expect, it, vi } from 'vitest'
import { createWebhookInbox, createWebhookSender, type WebhookHandler } from '../src/index'

// The tables below list every combination of their conditions. Each describe block first
// checks that its table is complete, so a missing or duplicated row fails the suite.
function product<T extends readonly (readonly unknown[])[]>(...domains: T): string[] {
  return domains.reduce<string[]>(
    (keys, domain) => keys.flatMap((key) => domain.map((value) => `${key}|${String(value)}`)),
    [''],
  )
}
const keyOf = (...values: unknown[]) => `|${values.map(String).join('|')}`

const post = (url: string) => ({
  url,
  headers: { 'webhook-id': 'msg_1' },
  body: '{}',
  signal: new AbortController().signal,
  trusted: false,
})
const echo = () =>
  vi.fn<WebhookHandler>(
    async (request) => new Response(`${request.method} ${request.url} ${await request.text()}`),
  )

describe('createWebhookInbox: which pattern matches which URL', () => {
  const patterns = { exact: 'pipe.invalid', wildcard: '*.pipe.invalid', label: ':id.pipe.invalid' }
  // url, then whether exact / wildcard / label match. Case, port and scheme never matter.
  const table = [
    ['https://pipe.invalid/hooks', true, false, false],
    ['https://a.pipe.invalid/hooks', false, true, true],
    ['https://A.PIPE.invalid/hooks', false, true, true],
    ['https://a.pipe.invalid:8080/hooks', false, true, true],
    ['http://a.pipe.invalid/hooks', false, true, true],
    ['https://a.b.pipe.invalid/hooks', false, true, false],
    ['https://xpipe.invalid/hooks', false, false, false],
    ['https://example.com/hooks', false, false, false],
    ['not a url', false, false, false],
  ] as const

  it('表はすべての URL を 1 回ずつ含む', () => {
    expect(new Set(table.map(([url]) => url)).size).toBe(table.length)
  })

  it.each(table)('%s', (url, exact, wildcard, label) => {
    const expected = { exact, wildcard, label }
    for (const [kind, hostname] of Object.entries(patterns)) {
      const inbox = createWebhookInbox()
      const handler = echo()
      inbox.attach(hostname, handler)
      expect(inbox.route(url)?.handler === handler, `${kind} ${hostname}`).toBe(
        expected[kind as keyof typeof expected],
      )
    }
  })
})

describe('createWebhookInbox: what a match captures', () => {
  const captures = {
    none: ['pipe.invalid', 'pipe.invalid'],
    wildcard: ['*.pipe.invalid', 'a.b.pipe.invalid'],
    named: [':id.pipe.invalid', 'abc.pipe.invalid'],
    several: [':id.:zone.invalid', 'a.b.invalid'],
    // The optional label is left out, so URLPattern reports it as undefined.
    omitted: ['{:id.}?pipe.invalid', 'pipe.invalid'],
  } as const
  const cases = ['lower', 'upper'] as const
  // capture kind, host case → params. Hosts are lowercased before matching, and labels
  // that were not captured are left out.
  const table = [
    ['none', 'lower', {}],
    ['none', 'upper', {}],
    ['wildcard', 'lower', { 0: 'a.b' }],
    ['wildcard', 'upper', { 0: 'a.b' }],
    ['named', 'lower', { id: 'abc' }],
    ['named', 'upper', { id: 'abc' }],
    ['several', 'lower', { id: 'a', zone: 'b' }],
    ['several', 'upper', { id: 'a', zone: 'b' }],
    ['omitted', 'lower', {}],
    ['omitted', 'upper', {}],
  ] as const

  it('表は取り出し方とホストの大文字小文字の組み合わせをすべて含む', () => {
    expect(table.map(([capture, hostCase]) => keyOf(capture, hostCase)).sort()).toEqual(
      product(Object.keys(captures), cases).sort(),
    )
  })

  it.each(table)('%s, %s host → %o', (capture, hostCase, params) => {
    const [hostname, host] = captures[capture]
    const inbox = createWebhookInbox()
    inbox.attach(hostname, echo())
    const url = `https://${hostCase === 'upper' ? host.toUpperCase() : host}/hooks`
    expect(inbox.route(url)?.params).toStrictEqual(params)
  })
})

describe('createWebhookInbox: overlapping patterns', () => {
  // Only wildcard and label patterns overlap, so only their order can change the answer.
  const orders = ['wildcard first', 'label first'] as const
  const depths = [1, 2] as const
  const table = [
    ['wildcard first', 1, 'wildcard'],
    ['wildcard first', 2, 'wildcard'],
    ['label first', 1, 'label'],
    ['label first', 2, 'wildcard'],
  ] as const

  it('表は順序と深さの組み合わせをすべて含む', () => {
    expect(table.map(([order, depth]) => keyOf(order, depth)).sort()).toEqual(
      product(orders, depths).sort(),
    )
  })

  it.each(table)('%s, depth %i → %s', (order, depth, winner) => {
    const inbox = createWebhookInbox()
    const handlers = { wildcard: echo(), label: echo() }
    const attach = {
      wildcard: () => inbox.attach('*.pipe.invalid', handlers.wildcard),
      label: () => inbox.attach(':id.pipe.invalid', handlers.label),
    }
    const sequence =
      order === 'wildcard first'
        ? (['wildcard', 'label'] as const)
        : (['label', 'wildcard'] as const)
    for (const kind of sequence) attach[kind]()
    const host = depth === 1 ? 'a.pipe.invalid' : 'a.b.pipe.invalid'
    expect(inbox.route(`https://${host}/hooks`)?.handler).toBe(handlers[winner])
  })
})

describe('createWebhookInbox: attaching twice', () => {
  const seconds = {
    same: '*.pipe.invalid',
    otherCase: '*.PIPE.invalid',
    different: ':id.pipe.invalid',
  }
  const table = [
    ['same', false, true],
    ['same', true, false],
    ['otherCase', false, true],
    ['otherCase', true, false],
    ['different', false, false],
    ['different', true, false],
  ] as const

  it('表は 2 つ目のパターンと、1 つ目を外したかの組み合わせをすべて含む', () => {
    expect(table.map(([second, detached]) => keyOf(second, detached)).sort()).toEqual(
      product(Object.keys(seconds), [false, true]).sort(),
    )
  })

  it.each(table)('second %s, first detached %s → throws %s', (second, detached, throws) => {
    const inbox = createWebhookInbox()
    const detach = inbox.attach('*.pipe.invalid', echo())
    if (detached) detach()
    const attach = () => inbox.attach(seconds[second], echo())
    if (throws) expect(attach).toThrow('already has a webhook handler')
    else expect(attach).not.toThrow()
  })

  it('detach は何度呼んでもよく、後からつないだ受け口を外さない', () => {
    const inbox = createWebhookInbox()
    const detach = inbox.attach('pipe.invalid', echo())
    detach()
    const next = echo()
    inbox.attach('pipe.invalid', next)
    detach()
    detach()
    expect(inbox.route('https://pipe.invalid/hooks')?.handler).toBe(next)
  })
})

describe('createWebhookSender: where a POST goes', () => {
  const urls = {
    matching: 'https://u1.pipe.invalid/hooks',
    other: 'https://example.com/hooks',
    invalid: 'not a url',
  }
  const states = ['attached', 'never', 'detached'] as const
  type Outcome = 'handler' | 'rejects' | 'passthrough' | 'refused'
  // url, inbox state, passthrough given, handler throws → outcome.
  // Routed means a matching URL with the handler still attached.
  const table: (readonly [
    keyof typeof urls,
    (typeof states)[number],
    boolean,
    boolean,
    Outcome,
  ])[] = [
    ['matching', 'attached', true, true, 'rejects'],
    ['matching', 'attached', true, false, 'handler'],
    ['matching', 'attached', false, true, 'rejects'],
    ['matching', 'attached', false, false, 'handler'],
    ['matching', 'never', true, true, 'passthrough'],
    ['matching', 'never', true, false, 'passthrough'],
    ['matching', 'never', false, true, 'refused'],
    ['matching', 'never', false, false, 'refused'],
    ['matching', 'detached', true, true, 'passthrough'],
    ['matching', 'detached', true, false, 'passthrough'],
    ['matching', 'detached', false, true, 'refused'],
    ['matching', 'detached', false, false, 'refused'],
    ['other', 'attached', true, true, 'passthrough'],
    ['other', 'attached', true, false, 'passthrough'],
    ['other', 'attached', false, true, 'refused'],
    ['other', 'attached', false, false, 'refused'],
    ['other', 'never', true, true, 'passthrough'],
    ['other', 'never', true, false, 'passthrough'],
    ['other', 'never', false, true, 'refused'],
    ['other', 'never', false, false, 'refused'],
    ['other', 'detached', true, true, 'passthrough'],
    ['other', 'detached', true, false, 'passthrough'],
    ['other', 'detached', false, true, 'refused'],
    ['other', 'detached', false, false, 'refused'],
    ['invalid', 'attached', true, true, 'passthrough'],
    ['invalid', 'attached', true, false, 'passthrough'],
    ['invalid', 'attached', false, true, 'refused'],
    ['invalid', 'attached', false, false, 'refused'],
    ['invalid', 'never', true, true, 'passthrough'],
    ['invalid', 'never', true, false, 'passthrough'],
    ['invalid', 'never', false, true, 'refused'],
    ['invalid', 'never', false, false, 'refused'],
    ['invalid', 'detached', true, true, 'passthrough'],
    ['invalid', 'detached', true, false, 'passthrough'],
    ['invalid', 'detached', false, true, 'refused'],
    ['invalid', 'detached', false, false, 'refused'],
  ]

  it('表は 4 つの条件の組み合わせをすべて含む', () => {
    expect(table.map(([u, s, p, t]) => keyOf(u, s, p, t)).sort()).toEqual(
      product(Object.keys(urls), states, [true, false], [true, false]).sort(),
    )
  })

  it.each(table)(
    'url %s, inbox %s, passthrough %s, handler throws %s → %s',
    async (url, state, withPassthrough, handlerThrows, outcome) => {
      const failure = new Error('handler failed')
      const handler = handlerThrows ? vi.fn<WebhookHandler>().mockRejectedValue(failure) : echo()
      const inbox = createWebhookInbox()
      if (state !== 'never') {
        const detach = inbox.attach('*.pipe.invalid', handler)
        if (state === 'detached') detach()
      }
      const passthrough = vi.fn(async () => ({ status: 202, body: 'sent' }))
      const send = createWebhookSender(withPassthrough ? { inbox, passthrough } : { inbox })
      const request = post(urls[url])
      const result = send(request)

      if (outcome === 'rejects') await expect(result).rejects.toBe(failure)
      else
        expect(await result).toEqual(
          {
            handler: { status: 200, body: `POST ${request.url} {}` },
            passthrough: { status: 202, body: 'sent' },
            refused: { error: 'connection_refused' },
          }[outcome],
        )
      expect(handler).toHaveBeenCalledTimes(outcome === 'handler' || outcome === 'rejects' ? 1 : 0)
      if (outcome === 'passthrough') expect(passthrough).toHaveBeenCalledExactlyOnceWith(request)
      else expect(passthrough).not.toHaveBeenCalled()
    },
  )

  it('受け口には元の URL、ヘッダー、本文、中断の合図と、当たった値を渡す', async () => {
    const inbox = createWebhookInbox()
    const handler = echo()
    inbox.attach(':id.pipe.invalid', handler)
    const abort = new AbortController()
    const url = 'https://u1.pipe.invalid/a?b=c'
    const result = await createWebhookSender({ inbox })({ ...post(url), signal: abort.signal })
    expect(result).toEqual({ status: 200, body: `POST ${url} {}` })
    const request = handler.mock.calls[0]![0]
    expect(request.url).toBe(url)
    expect(request.headers.get('webhook-id')).toBe('msg_1')
    expect(handler.mock.calls[0]![1]).toStrictEqual({ params: { id: 'u1' } })
    abort.abort()
    expect(request.signal.aborted).toBe(true)
  })
})
