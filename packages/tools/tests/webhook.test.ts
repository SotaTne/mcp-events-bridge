import { describe, expect, it, vi } from 'vitest'
import { createWebhookInbox, createWebhookSender, type WebhookHandler } from '../src/index'

const post = (url: string) => ({
  url,
  headers: { 'webhook-id': 'msg_1' },
  body: '{}',
  signal: new AbortController().signal,
  trusted: false,
})
const echo = (): WebhookHandler =>
  vi.fn(async (request: Request) => new Response(`${request.url} ${await request.text()}`))

describe('createWebhookInbox', () => {
  it('先につないだ受け口が勝つ', () => {
    const inbox = createWebhookInbox()
    const wildcard = echo()
    const exact = echo()
    inbox.attach('*.pipe.invalid', wildcard)
    inbox.attach('one.pipe.invalid', exact)
    expect(inbox.handlerFor('https://one.pipe.invalid/hooks')).toBe(wildcard)
    expect(inbox.handlerFor('https://a.b.pipe.invalid/hooks')).toBe(wildcard)
  })

  it(':名前はラベル 1 つ分だけに当たる', () => {
    const inbox = createWebhookInbox()
    const handler = echo()
    inbox.attach(':id.pipe.invalid', handler)
    expect(inbox.handlerFor('https://abc.pipe.invalid/hooks')).toBe(handler)
    expect(inbox.handlerFor('https://a.b.pipe.invalid/hooks')).toBeUndefined()
  })

  it('ワイルドカードは親ドメインそのものには当たらない', () => {
    const inbox = createWebhookInbox()
    inbox.attach('*.pipe.invalid', echo())
    expect(inbox.handlerFor('https://pipe.invalid/hooks')).toBeUndefined()
    expect(inbox.handlerFor('https://pipe.invalid.example/hooks')).toBeUndefined()
    expect(inbox.handlerFor('not a url')).toBeUndefined()
  })

  it('同じホストに 2 つ目はつなげず、外したあとはつなげる', () => {
    const inbox = createWebhookInbox()
    const detach = inbox.attach('Pipe.invalid', echo())
    expect(() => inbox.attach('pipe.invalid', echo())).toThrow('already has a webhook handler')
    detach()
    detach()
    expect(inbox.handlerFor('https://pipe.invalid/hooks')).toBeUndefined()
    const next = echo()
    inbox.attach('pipe.invalid', next)
    expect(inbox.handlerFor('https://PIPE.invalid/hooks')).toBe(next)
  })

  it('古い detach は後からつないだ受け口を外さない', () => {
    const inbox = createWebhookInbox()
    const detach = inbox.attach('pipe.invalid', echo())
    detach()
    const next = echo()
    inbox.attach('pipe.invalid', next)
    detach()
    expect(inbox.handlerFor('https://pipe.invalid/hooks')).toBe(next)
  })
})

describe('createWebhookSender', () => {
  it('受信箱宛ては元の URL のまま受け口へ渡し、ほかは passthrough へ回す', async () => {
    const inbox = createWebhookInbox()
    const handler = echo()
    inbox.attach('*.pipe.invalid', handler)
    const passthrough = vi.fn(async () => ({ status: 202, body: '' }))
    const send = createWebhookSender({ inbox, passthrough })

    const url = 'https://u1.pipe.invalid/hooks'
    expect(await send(post(url))).toEqual({ status: 200, body: `${url} {}` })
    const request = vi.mocked(handler).mock.calls[0]![0]
    expect(request.method).toBe('POST')
    expect(request.headers.get('webhook-id')).toBe('msg_1')
    expect(passthrough).not.toHaveBeenCalled()

    const external = post('https://example.com/hooks')
    expect(await send(external)).toEqual({ status: 202, body: '' })
    expect(passthrough).toHaveBeenCalledExactlyOnceWith(external)
  })

  it('passthrough がなければ受け口のない宛先を connection_refused にする', async () => {
    const inbox = createWebhookInbox()
    const detach = inbox.attach('pipe.invalid', echo())
    const send = createWebhookSender({ inbox })
    expect(await send(post('https://example.com/hooks'))).toEqual({ error: 'connection_refused' })
    detach()
    expect(await send(post('https://pipe.invalid/hooks'))).toEqual({ error: 'connection_refused' })
  })
})
