import type { ProtocolError } from '@modelcontextprotocol/client'
import { describe, expect, it } from 'vitest'
import { WEBHOOK_SUBSCRIPTION_ID_HEADER } from '../src/constants'
import { EventsError } from '../src/errors'
import { WebhookReceiver, type WebhookSink } from '../src/receiver'
import type { EventOccurrence } from '../src/schemas'
import {
  generateWebhookSecret,
  parseWebhookSecret,
  signWebhook,
  verifyWebhookSignature,
} from '../src/signature'

const URL = 'https://hooks.example.com/mcp/events'

async function signedRequest(options: {
  secret: string
  subscriptionId: string
  body: unknown
  webhookId?: string
  timestampSeconds?: number
}): Promise<Request> {
  const raw = typeof options.body === 'string' ? options.body : JSON.stringify(options.body)
  const webhookId = options.webhookId ?? `msg_${crypto.randomUUID()}`
  const seconds = options.timestampSeconds ?? Math.floor(Date.now() / 1000)
  const signature = await signWebhook(
    [parseWebhookSecret(options.secret)!],
    webhookId,
    seconds,
    raw,
  )
  return new Request(URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'webhook-id': webhookId,
      'webhook-timestamp': String(seconds),
      'webhook-signature': signature,
      [WEBHOOK_SUBSCRIPTION_ID_HEADER]: options.subscriptionId,
    },
    body: raw,
  })
}

function recordingSink(refuses = false) {
  const events: EventOccurrence[] = []
  const gaps: (string | null)[] = []
  const terminations: ProtocolError[] = []
  const sink: WebhookSink = {
    refuses: () => refuses,
    event: (occurrence) => events.push(occurrence),
    gap: (cursor) => gaps.push(cursor),
    terminated: (error) => terminations.push(error),
  }
  return { sink, events, gaps, terminations }
}

const occurrence = {
  eventId: 'e1',
  name: 'github.push',
  timestamp: '2026-12-14T00:00:00Z',
  data: { repo: 'owner/repo' },
  cursor: 'cur_1',
}

describe('signature', () => {
  it('generates secrets that parse, and rejects malformed ones', () => {
    const secret = generateWebhookSecret()
    expect(secret.startsWith('whsec_')).toBe(true)
    expect(parseWebhookSecret(secret)?.length).toBe(32)

    expect(parseWebhookSecret('no_prefix')).toBeUndefined()
    expect(parseWebhookSecret('whsec_not base64!')).toBeUndefined()
    expect(parseWebhookSecret(`whsec_${btoa('short')}`)).toBeUndefined()
  })

  it('accepts any matching v1 signature and rejects tampered content', async () => {
    const key = parseWebhookSecret(generateWebhookSecret())!
    const other = parseWebhookSecret(generateWebhookSecret())!
    const header = await signWebhook([other, key], 'msg_1', 1700000000, '{"a":1}')

    expect(await verifyWebhookSignature([key], 'msg_1', 1700000000, '{"a":1}', header)).toBe(true)
    expect(await verifyWebhookSignature([key], 'msg_1', 1700000000, '{"a":2}', header)).toBe(false)
    expect(await verifyWebhookSignature([key], 'msg_2', 1700000000, '{"a":1}', header)).toBe(false)
  })
})

describe('WebhookReceiver', () => {
  it('rejects wrong methods, missing headers, stale timestamps and oversized bodies', async () => {
    const receiver = new WebhookReceiver()
    const secret = generateWebhookSecret()

    const get = await receiver.handle(new Request(URL, { method: 'GET' }))
    expect(get.status).toBe(405)
    expect(get.headers.get('allow')).toBe('POST')

    expect((await receiver.handle(new Request(URL, { method: 'POST', body: '{}' }))).status).toBe(
      400,
    )

    const stale = await signedRequest({
      secret,
      subscriptionId: 'sub_1',
      timestampSeconds: Math.floor(Date.now() / 1000) - 301,
      body: { type: 'verification', challenge: 'c' },
    })
    expect((await receiver.handle(stale)).status).toBe(400)

    const big = await signedRequest({ secret, subscriptionId: 'sub_1', body: 'a'.repeat(262_145) })
    expect((await receiver.handle(big)).status).toBe(413)
  })

  it('answers a verification challenge for a pending secret and binds the subscription id', async () => {
    const receiver = new WebhookReceiver()
    const secret = generateWebhookSecret()
    const bound: string[] = []
    receiver.registerPending(secret, (id) => bound.push(id))
    expect(receiver.holds(secret)).toBe(true)

    const wrong = await signedRequest({
      secret: generateWebhookSecret(),
      subscriptionId: 'sub_1',
      body: { type: 'verification', challenge: 'chal' },
    })
    expect((await receiver.handle(wrong)).status).toBe(401)
    expect(bound).toEqual([])

    const right = await signedRequest({
      secret,
      subscriptionId: 'sub_1',
      body: { type: 'verification', challenge: 'chal' },
    })
    const response = await receiver.handle(right)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ challenge: 'chal' })
    expect(bound).toEqual(['sub_1'])
  })

  it('delivers verified events once and refuses unknown, unsigned or backpressured deliveries', async () => {
    const receiver = new WebhookReceiver()
    const secret = generateWebhookSecret()
    const { sink, events } = recordingSink()
    receiver.bind('sub_1', secret, sink)

    const unknown = await signedRequest({ secret, subscriptionId: 'sub_x', body: occurrence })
    expect((await receiver.handle(unknown)).status).toBe(503)

    const forged = await signedRequest({
      secret: generateWebhookSecret(),
      subscriptionId: 'sub_1',
      body: occurrence,
    })
    expect((await receiver.handle(forged)).status).toBe(401)
    expect(events).toEqual([])

    const delivery = await signedRequest({
      secret,
      subscriptionId: 'sub_1',
      webhookId: 'msg_1',
      body: occurrence,
    })
    const retry = await signedRequest({
      secret,
      subscriptionId: 'sub_1',
      webhookId: 'msg_1',
      body: occurrence,
    })
    expect((await receiver.handle(delivery)).status).toBe(200)
    expect((await receiver.handle(retry)).status).toBe(200)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ eventId: 'e1', name: 'github.push' })

    const full = recordingSink(true)
    receiver.bind('sub_2', secret, full.sink)
    const refused = await signedRequest({ secret, subscriptionId: 'sub_2', body: occurrence })
    expect((await receiver.handle(refused)).status).toBe(503)
    expect(full.events).toEqual([])
  })

  it('routes gap and terminated control bodies and stops after forget', async () => {
    const receiver = new WebhookReceiver()
    const secret = generateWebhookSecret()
    const { sink, gaps, terminations } = recordingSink()
    receiver.bind('sub_1', secret, sink)

    const gap = await signedRequest({
      secret,
      subscriptionId: 'sub_1',
      body: { type: 'gap', cursor: 'cur_9' },
    })
    expect((await receiver.handle(gap)).status).toBe(200)
    expect(gaps).toEqual(['cur_9'])

    const terminated = await signedRequest({
      secret,
      subscriptionId: 'sub_1',
      body: { type: 'terminated', error: { code: -32_024, message: 'Forbidden' } },
    })
    expect((await receiver.handle(terminated)).status).toBe(200)
    expect(terminations).toHaveLength(1)
    expect(terminations[0]).toBeInstanceOf(EventsError)
    expect((terminations[0] as EventsError).kind).toBe('forbidden')

    receiver.forget('sub_1', sink)
    const after = await signedRequest({ secret, subscriptionId: 'sub_1', body: occurrence })
    expect((await receiver.handle(after)).status).toBe(503)
  })
})
