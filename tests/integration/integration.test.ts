import {
  EVENTS_EXTENSION_ID,
  EVENTS_LIST_METHOD,
  EVENTS_SUBSCRIBE_METHOD,
  EVENTS_UNSUBSCRIBE_METHOD,
  EventsClientExtension,
  WEBHOOK_SUBSCRIPTION_ID_HEADER,
  type SubscribeEventsRequestParams,
} from '@mcp-events-bridge/webhook'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { createMcpHonoApp } from '@modelcontextprotocol/hono'
import {
  createMcpHandler,
  fromJsonSchema,
  McpServer,
  type ServerExtension,
} from '@modelcontextprotocol/server'
import {
  createBridge,
  createMemoryStore,
  formatEventRef,
  type EventStore,
  type StoredEvent,
} from '@mcp-events-bridge/core'
import { registerTools } from '@mcp-events-bridge/tools'
import { describe, expect, it } from 'vitest'

function createHonoClient(
  app: ReturnType<typeof createMcpHonoApp>,
  headers?: Record<string, string>,
) {
  const transport = new StreamableHTTPClientTransport(new URL('http://127.0.0.1/mcp'), {
    requestInit: headers ? { headers } : undefined,
    fetch: async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init)
      const headers = new Headers(request.headers)
      if (!headers.has('host')) {
        headers.set('host', new URL(request.url).host)
      }
      return app.fetch(new Request(request, { headers }))
    },
  })
  const client = new Client({ name: 'integration-client', version: '0.0.1' })
  return { client, transport }
}

describe('integration: core and tools without webhook', () => {
  it('fetches published events over Streamable HTTP across distinct Hono requests', async () => {
    const store = createMemoryStore()
    const bridge = createBridge({ toolName: 'github_events_fetch', store })
    const app = createMcpHonoApp()

    const handler = createMcpHandler(() => {
      const server = new McpServer({
        name: 'http-bridge-server',
        version: '0.0.1',
      })
      registerTools(server, bridge)
      return server
    })

    app.all('/mcp', (c) => handler.fetch(c.req.raw))

    const ref = await bridge.publish({
      name: 'github.push',
      data: { repo: 'example/repo', ref: 'refs/heads/main' },
    })

    const conn1 = createHonoClient(app)
    const conn2 = createHonoClient(app)
    await conn1.client.connect(conn1.transport)
    await conn2.client.connect(conn2.transport)

    try {
      const res1 = await conn1.client.callTool({
        name: 'github_events_fetch',
        arguments: { id: ref.id },
      })
      expect(res1.isError).toBeFalsy()
      expect(res1.structuredContent).toMatchObject({
        id: ref.id,
        name: 'github.push',
        data: { repo: 'example/repo', ref: 'refs/heads/main' },
      })

      const res2 = await conn2.client.callTool({
        name: 'github_events_fetch',
        arguments: { id: ref.id },
      })
      expect(res2.isError).toBeFalsy()
      expect(res2.structuredContent).toEqual(res1.structuredContent)
    } finally {
      await Promise.all([conn1.client.close(), conn2.client.close()])
    }
  })

  it('supports multiple bridges with distinct toolNames on one server without webhook', async () => {
    const githubBridge = createBridge({ toolName: 'github_events_fetch' })
    const stripeBridge = createBridge({ toolName: 'stripe_events_fetch' })
    const app = createMcpHonoApp()

    const handler = createMcpHandler(() => {
      const server = new McpServer({ name: 'multi-bridge', version: '0.0.1' })
      registerTools(server, githubBridge)
      registerTools(server, stripeBridge)
      return server
    })
    app.all('/mcp', (c) => handler.fetch(c.req.raw))

    const ghRef = await githubBridge.publish({
      name: 'github.push',
      data: { branch: 'main' },
    })
    const stRef = await stripeBridge.publish({
      name: 'payment.failed',
      data: { amount: 2500 },
    })

    expect(formatEventRef(ghRef)).toBe(
      `[mcp-events:github_events_fetch] github.push id=${ghRef.id}`,
    )
    expect(formatEventRef(stRef)).toBe(
      `[mcp-events:stripe_events_fetch] payment.failed id=${stRef.id}`,
    )

    const { client, transport } = createHonoClient(app)
    await client.connect(transport)
    try {
      const tools = await client.listTools()
      expect(tools.tools.map((t) => t.name).toSorted()).toEqual([
        'github_events_fetch',
        'stripe_events_fetch',
      ])

      const ghRes = await client.callTool({
        name: 'github_events_fetch',
        arguments: { id: ghRef.id },
      })
      const stRes = await client.callTool({
        name: 'stripe_events_fetch',
        arguments: { id: stRef.id },
      })
      expect(ghRes.structuredContent).toMatchObject({ name: 'github.push' })
      expect(stRes.structuredContent).toMatchObject({ name: 'payment.failed' })
    } finally {
      await client.close()
    }
  })

  it('supports custom EventStore with TTL expiration', async () => {
    let now = 1_000_000
    const records = new Map<string, { event: StoredEvent; expiresAt: number }>()
    const ttlStore: EventStore = {
      async put(id, event) {
        records.set(id, { event, expiresAt: now + 5_000 })
      },
      async get(id) {
        const entry = records.get(id)
        if (!entry || now >= entry.expiresAt) {
          records.delete(id)
          return null
        }
        return entry.event
      },
    }

    const bridge = createBridge({
      toolName: 'order_events_fetch',
      store: ttlStore,
    })
    const app = createMcpHonoApp()
    const handler = createMcpHandler(() => {
      const server = new McpServer({ name: 'ttl-server', version: '0.0.1' })
      registerTools(server, bridge)
      return server
    })
    app.all('/mcp', (c) => handler.fetch(c.req.raw))

    const ref = await bridge.publish({
      name: 'order.created',
      data: { orderId: 'ord_1' },
    })

    const { client, transport } = createHonoClient(app)
    await client.connect(transport)
    try {
      const active = await client.callTool({
        name: 'order_events_fetch',
        arguments: { id: ref.id },
      })
      expect(active.isError).toBeFalsy()

      now += 6_000
      const expired = await client.callTool({
        name: 'order_events_fetch',
        arguments: { id: ref.id },
      })
      expect(expired.isError).toBe(true)
    } finally {
      await client.close()
    }
  })

  it('isolates events per tenant scope across HTTP requests', async () => {
    const backing = new Map<string, StoredEvent>()
    const scopeStore = (tenantId: string): EventStore => ({
      async put(id, event) {
        backing.set(`${tenantId}:${id}`, event)
      },
      async get(id) {
        return backing.get(`${tenantId}:${id}`) ?? null
      },
    })

    const app = createMcpHonoApp()
    const handler = createMcpHandler(({ authInfo }) => {
      const tenantId = authInfo?.clientId ?? 'anonymous'
      const bridge = createBridge({
        toolName: 'tenant_events_fetch',
        store: scopeStore(tenantId),
      })
      const server = new McpServer({ name: 'tenant-server', version: '0.0.1' })
      registerTools(server, bridge)
      return server
    })

    app.all('/mcp', (c) => {
      const tenant = c.req.header('x-tenant-id') ?? 'anonymous'
      return handler.fetch(c.req.raw, {
        authInfo: { token: 'test', clientId: tenant, scopes: [] },
      })
    })

    const bridgeA = createBridge({
      toolName: 'tenant_events_fetch',
      store: scopeStore('tenant-a'),
    })
    const refA = await bridgeA.publish({
      name: 'tenant.secret',
      data: { note: 'confidential' },
    })

    const clientA = createHonoClient(app, { 'x-tenant-id': 'tenant-a' })
    const clientB = createHonoClient(app, { 'x-tenant-id': 'tenant-b' })
    await Promise.all([
      clientA.client.connect(clientA.transport),
      clientB.client.connect(clientB.transport),
    ])

    try {
      const okA = await clientA.client.callTool({
        name: 'tenant_events_fetch',
        arguments: { id: refA.id },
      })
      expect(okA.isError).toBeFalsy()
      expect(okA.structuredContent).toMatchObject({ id: refA.id })

      const deniedB = await clientB.client.callTool({
        name: 'tenant_events_fetch',
        arguments: { id: refA.id },
      })
      expect(deniedB.isError).toBe(true)
    } finally {
      await Promise.all([clientA.client.close(), clientB.client.close()])
    }
  })
})

async function signStandardWebhook(
  whsec: string,
  webhookId: string,
  timestampSeconds: number,
  rawBody: string,
): Promise<string> {
  const b64 = whsec.slice('whsec_'.length)
  const raw = Uint8Array.from(atob(b64), (c) => c.codePointAt(0)!)
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    raw,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = new Uint8Array(
    await globalThis.crypto.subtle.sign(
      'HMAC',
      key,
      new TextEncoder().encode(`${webhookId}.${timestampSeconds}.${rawBody}`),
    ),
  )
  let binary = ''
  for (const byte of sig) binary += String.fromCodePoint(byte)
  return `v1,${btoa(binary)}`
}

describe('integration: webhook polyfill -> bridge -> MCP tools', () => {
  it('subscribes via EventsClientExtension, receives signed webhook, publishes via bridge, and serves via Hono MCP server', async () => {
    let secret = ''
    let subscriptionId = ''
    let handleWebhook!: (request: Request) => Promise<Response>

    const anyObject = fromJsonSchema<Record<string, unknown>>({ type: 'object' })
    const upstreamEventsExt: ServerExtension = {
      id: EVENTS_EXTENSION_ID,
      setup(ctx) {
        ctx.setRequestHandler(EVENTS_LIST_METHOD, { params: anyObject }, () => ({
          events: [
            {
              name: 'github.push',
              delivery: ['webhook'],
              inputSchema: { type: 'object' },
              payloadSchema: { type: 'object' },
            },
          ],
        }))

        ctx.setRequestHandler(EVENTS_SUBSCRIBE_METHOD, { params: anyObject }, async (params) => {
          const sub = params as unknown as SubscribeEventsRequestParams
          secret = sub.delivery.secret
          subscriptionId = 'sub_e2e_1'

          const verifyBody = JSON.stringify({
            type: 'verification',
            challenge: 'chal_e2e',
          })
          const ts = Math.floor(Date.now() / 1000)
          const msgId = 'msg_verify_e2e'
          const sig = await signStandardWebhook(secret, msgId, ts, verifyBody)
          const verifyRes = await handleWebhook(
            new Request(sub.delivery.url, {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'webhook-id': msgId,
                'webhook-timestamp': String(ts),
                'webhook-signature': sig,
                [WEBHOOK_SUBSCRIPTION_ID_HEADER]: subscriptionId,
              },
              body: verifyBody,
            }),
          )
          expect(verifyRes.status).toBe(200)

          return {
            id: subscriptionId,
            refreshBefore: new Date(Date.now() + 60_000).toISOString(),
            cursor: 'cur_0',
          }
        })

        ctx.setRequestHandler(EVENTS_UNSUBSCRIBE_METHOD, { params: anyObject }, () => ({}))
      },
    }

    const upstreamHandler = createMcpHandler(() => {
      return new McpServer(
        { name: 'upstream-events-server', version: '0.0.1' },
        { extensions: [upstreamEventsExt] },
      )
    })

    const eventsExt = new EventsClientExtension({
      webhook: { url: 'http://127.0.0.1/webhook' },
    })
    handleWebhook = eventsExt.createWebhookHandler()

    const upstreamClient = new Client(
      { name: 'bridge-app-client', version: '0.0.1' },
      { versionNegotiation: { mode: 'auto' }, extensions: [eventsExt] },
    )
    const upstreamTransport = new StreamableHTTPClientTransport(new URL('http://127.0.0.1/mcp'), {
      fetch: async (input, init) =>
        upstreamHandler.fetch(input instanceof Request ? input : new Request(input, init)),
    })
    await upstreamClient.connect(upstreamTransport)

    const bridge = createBridge({ toolName: 'github_events_fetch' })
    const bridgeApp = createMcpHonoApp()
    bridgeApp.post('/webhook', (c) => handleWebhook(c.req.raw))
    const bridgeHandler = createMcpHandler(() => {
      const server = new McpServer({ name: 'bridge-server', version: '0.0.1' })
      registerTools(server, bridge)
      return server
    })
    bridgeApp.all('/mcp', (c) => bridgeHandler.fetch(c.req.raw))

    const subscription = await eventsExt.subscribe({ name: 'github.push' })
    expect(subscription.cursor).toBe('cur_0')

    // Simulate upstream server POSTing two signed events to Hono /webhook endpoint
    const event1Body = JSON.stringify({
      eventId: 'gh_delivery_99',
      name: 'github.push',
      timestamp: '2026-12-14T00:00:00Z',
      data: { repo: 'example/repo', ref: 'refs/heads/main' },
      cursor: 'cur_1',
      _meta: { traceId: 't_1' },
    })
    const event2Body = JSON.stringify({
      eventId: 'gh_delivery_100',
      name: 'github.push',
      timestamp: '2026-12-14T00:00:05Z',
      data: { repo: 'example/repo', ref: 'refs/heads/v2' },
      cursor: 'cur_2',
    })
    const ts = Math.floor(Date.now() / 1000)

    for (const [msgId, rawBody] of [
      ['msg_evt_99', event1Body],
      ['msg_evt_100', event2Body],
    ] as const) {
      const sig = await signStandardWebhook(secret, msgId, ts, rawBody)
      const deliveryRes = await bridgeApp.fetch(
        new Request('http://127.0.0.1/webhook', {
          method: 'POST',
          headers: {
            host: '127.0.0.1',
            'content-type': 'application/json',
            'webhook-id': msgId,
            'webhook-timestamp': String(ts),
            'webhook-signature': sig,
            [WEBHOOK_SUBSCRIPTION_ID_HEADER]: subscriptionId,
          },
          body: rawBody,
        }),
      )
      expect(deliveryRes.status).toBe(200)
    }

    const notifications: string[] = []
    let publishedId = ''

    for await (const event of subscription) {
      if (event.eventId === 'gh_delivery_99') {
        expect(subscription.cursor).toBe('cur_0')
        const ref = await bridge.publish(event)
        publishedId = ref.id
        notifications.push(formatEventRef(ref))
      } else {
        // Asking for the next event advanced cursor past event 1
        expect(subscription.cursor).toBe('cur_1')
        break
      }
    }

    expect(notifications).toEqual([
      `[mcp-events:github_events_fetch] github.push id=${publishedId}`,
    ])

    // Agent fetches full StoredEvent via MCP tool over Streamable HTTP
    const agent = createHonoClient(bridgeApp)
    await agent.client.connect(agent.transport)
    try {
      const fetched = await agent.client.callTool({
        name: 'github_events_fetch',
        arguments: { id: publishedId },
      })
      expect(fetched.isError).toBeFalsy()
      expect(fetched.structuredContent).toMatchObject({
        id: publishedId,
        eventId: 'gh_delivery_99',
        name: 'github.push',
        data: { repo: 'example/repo', ref: 'refs/heads/main' },
      })
      expect('cursor' in (fetched.structuredContent as object)).toBe(false)
      expect('_meta' in (fetched.structuredContent as object)).toBe(false)
    } finally {
      await Promise.all([agent.client.close(), upstreamClient.close()])
    }
  })
})
