import {
  Client,
  ProtocolError,
  SdkError,
  SdkErrorCode,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client'
import { createMcpHandler, McpServer, type ServerExtension } from '@modelcontextprotocol/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as z from 'zod/v4'
import {
  EVENTS_EXTENSION_ID,
  EVENTS_LIST_METHOD,
  EVENTS_SUBSCRIBE_METHOD,
  EVENTS_UNSUBSCRIBE_METHOD,
  EventsClientExtension,
  EventsError,
  NoCompatibleDeliveryModeError,
  WEBHOOK_SUBSCRIPTION_ID_HEADER,
  type EventDescriptor,
  type SubscribeEventsRequestParams,
} from '../src/index'
import { generateWebhookSecret, parseWebhookSecret, signWebhook } from '../src/signature'

const PASS_SCHEMA = z.looseObject({})

async function makeSignedRequest(options: {
  secret: string
  subscriptionId: string
  webhookId?: string
  timestampSeconds?: number
  body: unknown
}) {
  const rawBody = typeof options.body === 'string' ? options.body : JSON.stringify(options.body)
  const webhookId = options.webhookId ?? `msg_${crypto.randomUUID()}`
  const timestampSeconds = options.timestampSeconds ?? Math.floor(Date.now() / 1000)
  const key = parseWebhookSecret(options.secret)!
  const signature = await signWebhook([key], webhookId, timestampSeconds, rawBody)

  return new Request('https://hooks.example.com/mcp/events', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'webhook-id': webhookId,
      'webhook-timestamp': String(timestampSeconds),
      'webhook-signature': signature,
      [WEBHOOK_SUBSCRIPTION_ID_HEADER]: options.subscriptionId,
    },
    body: rawBody,
  })
}

function createMockEventsServer(opts: {
  events: EventDescriptor[]
  onSubscribe?: (
    params: SubscribeEventsRequestParams,
    headers: Headers,
  ) => Promise<{
    id: string
    refreshBefore: string | null
    cursor?: string | null
    truncated?: boolean
  }>
  onUnsubscribe?: (params: Record<string, unknown>) => Promise<void>
  subscribeError?: ProtocolError
}) {
  const capturedHeaders: Array<{ method: string; headers: Headers }> = []

  const extension: ServerExtension = {
    id: EVENTS_EXTENSION_ID,
    setup(ctx) {
      ctx.setRequestHandler(EVENTS_LIST_METHOD, { params: PASS_SCHEMA }, () => ({
        events: opts.events,
      }))

      ctx.setRequestHandler(EVENTS_SUBSCRIBE_METHOD, { params: PASS_SCHEMA }, async (params) => {
        if (opts.subscribeError) {
          throw opts.subscribeError
        }
        const subParams = params as unknown as SubscribeEventsRequestParams
        const headers =
          capturedHeaders.findLast((entry) => entry.method === EVENTS_SUBSCRIBE_METHOD)?.headers ??
          new Headers()
        if (opts.onSubscribe) {
          return await opts.onSubscribe(subParams, headers)
        }
        return {
          id: 'sub_default',
          refreshBefore: new Date(Date.now() + 60_000).toISOString(),
          cursor: subParams.cursor ?? 'cur_0',
        }
      })

      ctx.setRequestHandler(EVENTS_UNSUBSCRIBE_METHOD, { params: PASS_SCHEMA }, async (params) => {
        await opts.onUnsubscribe?.(params)
        return {}
      })
    },
  }

  const handler = createMcpHandler(() => {
    return new McpServer(
      { name: 'mock-events-server', version: '0.0.1' },
      { extensions: [extension] },
    )
  })

  const fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response> = async (
    input,
    init,
  ) => {
    const request = input instanceof Request ? input : new Request(input, init)
    if (request.method === 'POST') {
      const cloned = request.clone()
      const text = await cloned.text()
      try {
        const parsed = JSON.parse(text) as { method?: string }
        if (parsed.method) {
          capturedHeaders.push({
            method: parsed.method,
            headers: new Headers(request.headers),
          })
        }
      } catch {
        // ignore non-JSON
      }
    }
    return handler.fetch(request)
  }

  return { fetch, capturedHeaders }
}

async function connectWebhookClient(
  serverFetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
  extOptions?: ConstructorParameters<typeof EventsClientExtension>[0],
) {
  const events = new EventsClientExtension(extOptions)
  const client = new Client(
    { name: 'webhook-test-client', version: '0.0.1' },
    { versionNegotiation: { mode: 'auto' }, extensions: [events] },
  )
  const transport = new StreamableHTTPClientTransport(new URL('http://127.0.0.1/mcp'), {
    fetch: serverFetch,
  })
  await client.connect(transport)
  return { events, client }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('@mcp-events-bridge/webhook', () => {
  it('validates HTTP method, headers, timestamp tolerance, body size, and signatures', async () => {
    const events = new EventsClientExtension({
      webhook: { url: 'https://hooks.example.com/mcp/events' },
    })
    const handler = events.createWebhookHandler()
    const secret = generateWebhookSecret()

    // 405 on GET
    const getRes = await handler(
      new Request('https://hooks.example.com/mcp/events', { method: 'GET' }),
    )
    expect(getRes.status).toBe(405)
    expect(getRes.headers.get('allow')).toBe('POST')

    // 400 on missing required headers
    const missingHeadersRes = await handler(
      new Request('https://hooks.example.com/mcp/events', {
        method: 'POST',
        body: '{}',
      }),
    )
    expect(missingHeadersRes.status).toBe(400)

    // 400 on stale timestamp (> 300s)
    const staleReq = await makeSignedRequest({
      secret,
      subscriptionId: 'sub_1',
      timestampSeconds: Math.floor(Date.now() / 1000) - 301,
      body: { type: 'verification', challenge: 'abc' },
    })
    expect((await handler(staleReq)).status).toBe(400)

    // 413 on payload > 256 KiB
    const oversized = 'a'.repeat(262_145)
    const bigReq = await makeSignedRequest({
      secret,
      subscriptionId: 'sub_1',
      body: oversized,
    })
    expect((await handler(bigReq)).status).toBe(413)

    // 503 on unknown subscription id for event delivery
    const unknownSubReq = await makeSignedRequest({
      secret,
      subscriptionId: 'sub_unknown',
      body: {
        eventId: 'e1',
        name: 'github.push',
        timestamp: '2026-12-14T00:00:00Z',
        data: {},
      },
    })
    expect((await handler(unknownSubReq)).status).toBe(503)

    // 401 on verification with unknown/bad secret
    const badVerifyReq = await makeSignedRequest({
      secret,
      subscriptionId: 'sub_unknown',
      body: { type: 'verification', challenge: 'chal_1' },
    })
    expect((await handler(badVerifyReq)).status).toBe(401)
  })

  it('registers via events/subscribe, answers verification challenge, routes & deduplicates events, and unsubscribes on cancel', async () => {
    const eventsDescriptor: EventDescriptor = {
      name: 'github.push',
      delivery: ['webhook'],
      inputSchema: {
        type: 'object',
        properties: { repo: { type: 'string' } },
      },
      payloadSchema: { type: 'object' },
    }

    let handleWebhook!: (request: Request) => Promise<Response>
    let capturedSecret = ''
    const unsubscribedCalls: Record<string, unknown>[] = []

    const mockServer = createMockEventsServer({
      events: [eventsDescriptor],
      async onSubscribe(params) {
        capturedSecret = params.delivery.secret
        const subId = 'sub_123'
        // Server sends verification challenge BEFORE returning events/subscribe result
        const verifyReq = await makeSignedRequest({
          secret: capturedSecret,
          subscriptionId: subId,
          body: { type: 'verification', challenge: 'chal_ok' },
        })
        const verifyRes = await handleWebhook(verifyReq)
        expect(verifyRes.status).toBe(200)
        expect(await verifyRes.json()).toEqual({ challenge: 'chal_ok' })

        return {
          id: subId,
          refreshBefore: new Date(Date.now() + 60_000).toISOString(),
          cursor: 'cur_start',
        }
      },
      async onUnsubscribe(params) {
        unsubscribedCalls.push(params)
      },
    })

    const { events, client } = await connectWebhookClient(mockServer.fetch, {
      webhook: { url: 'https://hooks.example.com/mcp/events' },
    })
    handleWebhook = events.createWebhookHandler()

    const subscription = await events.subscribe<{ ref: string }>({
      name: 'github.push',
      arguments: { repo: 'owner/repo' },
    })

    expect(subscription.deliveryMode).toBe('webhook')
    expect(subscription.cursor).toBe('cur_start')

    // Bad signature is rejected with 401
    const badSigReq = await makeSignedRequest({
      secret: generateWebhookSecret(),
      subscriptionId: 'sub_123',
      body: {
        eventId: 'evt_bad',
        name: 'github.push',
        timestamp: '2026-12-14T00:00:00Z',
        data: { ref: 'bad' },
      },
    })
    expect((await handleWebhook(badSigReq)).status).toBe(401)

    // Duplicate webhook-id is acknowledged with 200 without duplicating delivery
    const payload = {
      eventId: 'evt_1',
      name: 'github.push',
      timestamp: '2026-12-14T00:00:00Z',
      data: { ref: 'refs/heads/main' },
      cursor: 'cur_1',
    }
    const req1 = await makeSignedRequest({
      secret: capturedSecret,
      subscriptionId: 'sub_123',
      webhookId: 'msg_dup_1',
      body: payload,
    })
    const req1Dup = await makeSignedRequest({
      secret: capturedSecret,
      subscriptionId: 'sub_123',
      webhookId: 'msg_dup_1',
      body: payload,
    })

    expect((await handleWebhook(req1)).status).toBe(200)
    expect((await handleWebhook(req1Dup)).status).toBe(200)

    const received: string[] = []
    for await (const item of subscription) {
      received.push(`${item.eventId}:${item.data.ref}`)
      expect(subscription.cursor).toBe('cur_start')
      break
    }

    expect(received).toEqual(['evt_1:refs/heads/main'])
    expect(unsubscribedCalls).toHaveLength(1)
    expect(unsubscribedCalls[0]).toMatchObject({
      name: 'github.push',
      arguments: { repo: 'owner/repo' },
      delivery: { url: 'https://hooks.example.com/mcp/events' },
    })

    await client.close()
  })

  it('refreshes TTL at 3/4 of grant duration and shares identical subscriptions', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-14T00:00:00Z'))

    let subscribeCount = 0
    let unsubscribeCount = 0
    const gaps: Array<string | null> = []

    const mockServer = createMockEventsServer({
      events: [
        {
          name: 'ticker.tick',
          delivery: ['webhook'],
          inputSchema: { type: 'object' },
          payloadSchema: { type: 'object' },
        },
      ],
      async onSubscribe() {
        subscribeCount += 1
        return {
          id: 'sub_ttl',
          refreshBefore: new Date(Date.now() + 40_000).toISOString(),
          cursor: `cur_${subscribeCount}`,
          truncated: subscribeCount > 1,
        }
      },
      async onUnsubscribe() {
        unsubscribeCount += 1
      },
    })

    const { events, client } = await connectWebhookClient(mockServer.fetch, {
      webhook: { url: 'https://hooks.example.com/mcp/events' },
    })

    const sub1 = await events.subscribe({
      name: 'ticker.tick',
      onGap: (cursor) => gaps.push(cursor),
    })
    const sub2 = await events.subscribe({
      name: 'ticker.tick',
    })

    // Shared identical subscription only sent events/subscribe once
    expect(subscribeCount).toBe(1)

    // Before 3/4 (30s): not yet refreshed
    await vi.advanceTimersByTimeAsync(29_000)
    expect(subscribeCount).toBe(1)

    // At 3/4 (30s): refreshed
    await vi.advanceTimersByTimeAsync(1_500)
    expect(subscribeCount).toBe(2)
    expect(gaps).toContain('cur_2')

    // Cancelling first subscriber does NOT unsubscribe on server
    await sub1.cancel()
    expect(unsubscribeCount).toBe(0)

    // Cancelling last subscriber sends events/unsubscribe
    await sub2.cancel()
    expect(unsubscribeCount).toBe(1)

    await client.close()
  })

  it('handles gap and terminated control bodies', async () => {
    let secret = ''
    let handleWebhook!: (request: Request) => Promise<Response>
    const gaps: Array<string | null> = []

    const mockServer = createMockEventsServer({
      events: [
        {
          name: 'build.finished',
          delivery: ['webhook'],
          inputSchema: { type: 'object' },
          payloadSchema: { type: 'object' },
        },
      ],
      async onSubscribe(params) {
        secret = params.delivery.secret
        return {
          id: 'sub_ctrl',
          refreshBefore: new Date(Date.now() + 60_000).toISOString(),
          cursor: 'cur_0',
        }
      },
    })

    const { events, client } = await connectWebhookClient(mockServer.fetch, {
      webhook: { url: 'https://hooks.example.com/mcp/events' },
    })
    handleWebhook = events.createWebhookHandler()

    const sub = await events.subscribe({
      name: 'build.finished',
      onGap: (c) => gaps.push(c),
    })

    const gapReq = await makeSignedRequest({
      secret,
      subscriptionId: 'sub_ctrl',
      body: { type: 'gap', cursor: 'cur_skipped' },
    })
    expect((await handleWebhook(gapReq)).status).toBe(200)
    expect(gaps).toEqual(['cur_skipped'])
    expect(sub.cursor).toBe('cur_skipped')

    const terminatedReq = await makeSignedRequest({
      secret,
      subscriptionId: 'sub_ctrl',
      body: {
        type: 'terminated',
        error: { code: -32_024, message: 'Access revoked' },
      },
    })
    expect((await handleWebhook(terminatedReq)).status).toBe(200)

    await expect(
      (async () => {
        for await (const _item of sub) {
          // should reject
        }
      })(),
    ).rejects.toMatchObject({
      code: -32_024,
      kind: 'forbidden',
    })

    await client.close()
  })

  it('enforces webhook-only delivery mode and secretProvider validation', async () => {
    const mockServer = createMockEventsServer({
      events: [
        {
          name: 'poll.only',
          delivery: ['poll'],
          inputSchema: { type: 'object' },
          payloadSchema: { type: 'object' },
        },
        {
          name: 'dual.event',
          delivery: ['webhook', 'poll', 'push'],
          inputSchema: { type: 'object' },
          payloadSchema: { type: 'object' },
        },
      ],
    })

    // Missing webhook option
    const withoutWebhook = await connectWebhookClient(mockServer.fetch)
    await expect(withoutWebhook.events.subscribe({ name: 'dual.event' })).rejects.toBeInstanceOf(
      NoCompatibleDeliveryModeError,
    )
    await withoutWebhook.client.close()

    // Forcing poll or push rejects with NoCompatibleDeliveryModeError
    const withWebhook = await connectWebhookClient(mockServer.fetch, {
      webhook: { url: 'https://hooks.example.com/mcp/events' },
    })
    await expect(
      withWebhook.events.subscribe({ name: 'dual.event', delivery: 'poll' }),
    ).rejects.toBeInstanceOf(NoCompatibleDeliveryModeError)
    await expect(
      withWebhook.events.subscribe({ name: 'dual.event', delivery: 'push' }),
    ).rejects.toBeInstanceOf(NoCompatibleDeliveryModeError)
    await expect(withWebhook.events.subscribe({ name: 'poll.only' })).rejects.toBeInstanceOf(
      NoCompatibleDeliveryModeError,
    )
    await withWebhook.client.close()

    // Invalid secretProvider format rejects with TypeError
    const badSecretClient = await connectWebhookClient(mockServer.fetch, {
      webhook: {
        url: 'https://hooks.example.com/mcp/events',
        secretProvider: () => 'not_a_whsec',
      },
    })
    await expect(badSecretClient.events.subscribe({ name: 'dual.event' })).rejects.toBeInstanceOf(
      TypeError,
    )
    await badSecretClient.client.close()

    // Reusing secret across two distinct open subscriptions rejects with TypeError
    const reusedSecret = generateWebhookSecret()
    const dupSecretClient = await connectWebhookClient(mockServer.fetch, {
      webhook: {
        url: 'https://hooks.example.com/mcp/events',
        secretProvider: () => reusedSecret,
      },
    })
    const first = await dupSecretClient.events.subscribe({
      name: 'dual.event',
      arguments: { channel: 'a' },
    })
    await expect(
      dupSecretClient.events.subscribe({
        name: 'dual.event',
        arguments: { channel: 'b' },
      }),
    ).rejects.toBeInstanceOf(TypeError)
    await first.cancel()
    await dupSecretClient.client.close()
  })

  it('sends Mcp-Param headers including base64 sentinel encoding and maps EventsError kinds', async () => {
    const mockServer = createMockEventsServer({
      events: [
        {
          name: 'repo.event',
          delivery: ['webhook'],
          inputSchema: {
            type: 'object',
            properties: {
              repo: { type: 'string', 'x-mcp-header': 'Repo' },
              note: { type: 'string', 'x-mcp-header': 'Note' },
            },
          },
          payloadSchema: { type: 'object' },
        },
        {
          name: 'forbidden.event',
          delivery: ['webhook'],
          inputSchema: { type: 'object' },
          payloadSchema: { type: 'object' },
        },
      ],
      async onSubscribe(params) {
        if (params.name === 'forbidden.event') {
          throw new EventsError('forbidden', 'Denied')
        }
        return {
          id: 'sub_param',
          refreshBefore: new Date(Date.now() + 60_000).toISOString(),
          cursor: null,
        }
      },
    })

    const { events, client } = await connectWebhookClient(mockServer.fetch, {
      webhook: { url: 'https://hooks.example.com/mcp/events' },
    })

    const sub = await events.subscribe({
      name: 'repo.event',
      arguments: {
        repo: 'owner/repo',
        note: '日本語\n改行',
      },
    })

    const subscribeHeaders = mockServer.capturedHeaders.find(
      (entry) => entry.method === EVENTS_SUBSCRIBE_METHOD,
    )?.headers
    expect(subscribeHeaders?.get('Mcp-Param-Repo')).toBe('owner/repo')
    expect(subscribeHeaders?.get('Mcp-Param-Note')).toMatch(/^=\?base64\?[A-Za-z0-9+/=]+\?=$/)

    await sub.cancel()

    await expect(events.subscribe({ name: 'forbidden.event' })).rejects.toMatchObject({
      code: -32_024,
      kind: 'forbidden',
    })

    await client.close()
  })

  it('ends active subscriptions with ConnectionClosed and preserves user client.onclose', async () => {
    const mockServer = createMockEventsServer({
      events: [
        {
          name: 'session.test',
          delivery: ['webhook'],
          inputSchema: { type: 'object' },
          payloadSchema: { type: 'object' },
        },
      ],
    })

    const { events, client } = await connectWebhookClient(mockServer.fetch, {
      webhook: { url: 'https://hooks.example.com/mcp/events' },
    })

    let userOnCloseCalled = false
    client.onclose = () => {
      userOnCloseCalled = true
    }

    const sub = await events.subscribe({ name: 'session.test' })
    const iterPromise = (async () => {
      for await (const _item of sub) {
        // wait for close
      }
    })()

    await client.close()

    await expect(iterPromise).rejects.toSatisfy(
      (err: unknown) => err instanceof SdkError && err.code === SdkErrorCode.ConnectionClosed,
    )
    expect(userOnCloseCalled).toBe(true)
  })

  it('lists event types with the SDK list({ cursor }) signature', async () => {
    const descriptor: EventDescriptor = {
      name: 'github.push',
      delivery: ['webhook'],
      inputSchema: { type: 'object' },
      payloadSchema: { type: 'object' },
    }
    const mockServer = createMockEventsServer({ events: [descriptor] })
    const listParams: unknown[] = []
    const serverFetch: typeof mockServer.fetch = async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init)
      if (request.method === 'POST') {
        try {
          const parsed = JSON.parse(await request.clone().text()) as {
            method?: string
            params?: unknown
          }
          if (parsed.method === EVENTS_LIST_METHOD) listParams.push(parsed.params)
        } catch {
          // ignore non-JSON
        }
      }
      return mockServer.fetch(request)
    }
    const { events, client } = await connectWebhookClient(serverFetch, {
      webhook: { url: 'https://hooks.example.com/mcp/events' },
    })

    const all = await events.list()
    expect(all.events.map((event) => event.name)).toEqual(['github.push'])

    const page = await events.list({ cursor: 'page_2' })
    expect(page.events.map((event) => event.name)).toEqual(['github.push'])
    expect(listParams.at(-1)).toMatchObject({ cursor: 'page_2' })

    await client.close()
  })
})
