import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { createMcpHonoApp } from '@modelcontextprotocol/hono'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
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
