import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { createMcpHonoApp } from '@modelcontextprotocol/hono'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import {
  createEventKeeper,
  createMemoryStore,
  formatEventRef,
  type EventStore,
  type StoredEvent,
} from '@mcp-events-bridge/core'
import { registerReadTool } from '@mcp-events-bridge/tools'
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
  it('reads kept events over Streamable HTTP across distinct Hono requests', async () => {
    const store = createMemoryStore()
    const keeper = createEventKeeper({ toolName: 'github_events_read_by_id', store })
    const app = createMcpHonoApp()

    const mcpHandler = createMcpHandler(() => {
      const server = new McpServer({
        name: 'http-keeper-server',
        version: '0.0.1',
      })
      registerReadTool(server, keeper)
      return server
    })

    app.all('/mcp', (c) => mcpHandler.fetch(c.req.raw))

    const ref = await keeper.keep({
      name: 'github.push',
      data: { repo: 'example/repo', ref: 'refs/heads/main' },
    })

    const conn1 = createHonoClient(app)
    const conn2 = createHonoClient(app)
    await conn1.client.connect(conn1.transport)
    await conn2.client.connect(conn2.transport)

    try {
      const res1 = await conn1.client.callTool({
        name: 'github_events_read_by_id',
        arguments: { id: ref.id },
      })
      expect(res1.isError).toBeFalsy()
      expect(res1.structuredContent).toMatchObject({
        id: ref.id,
        name: 'github.push',
        data: { repo: 'example/repo', ref: 'refs/heads/main' },
      })

      const res2 = await conn2.client.callTool({
        name: 'github_events_read_by_id',
        arguments: { id: ref.id },
      })
      expect(res2.isError).toBeFalsy()
      expect(res2.structuredContent).toEqual(res1.structuredContent)
    } finally {
      await Promise.all([conn1.client.close(), conn2.client.close()])
    }
  })

  it('supports multiple keepers with distinct toolNames on one server without webhook', async () => {
    const githubKeeper = createEventKeeper({ toolName: 'github_events_read_by_id' })
    const stripeKeeper = createEventKeeper({ toolName: 'stripe_events_read_by_id' })
    const app = createMcpHonoApp()

    const mcpHandler = createMcpHandler(() => {
      const server = new McpServer({ name: 'multi-keeper', version: '0.0.1' })
      registerReadTool(server, githubKeeper)
      registerReadTool(server, stripeKeeper)
      return server
    })
    app.all('/mcp', (c) => mcpHandler.fetch(c.req.raw))

    const githubRef = await githubKeeper.keep({
      name: 'github.push',
      data: { branch: 'main' },
    })
    const stripeRef = await stripeKeeper.keep({
      name: 'payment.failed',
      data: { amount: 2500 },
    })

    expect(formatEventRef(githubRef)).toBe(
      `[mcp-events:github_events_read_by_id] github.push id=${githubRef.id}`,
    )
    expect(formatEventRef(stripeRef)).toBe(
      `[mcp-events:stripe_events_read_by_id] payment.failed id=${stripeRef.id}`,
    )

    const { client, transport } = createHonoClient(app)
    await client.connect(transport)
    try {
      const tools = await client.listTools()
      expect(tools.tools.map((t) => t.name).toSorted()).toEqual([
        'github_events_read_by_id',
        'stripe_events_read_by_id',
      ])

      const githubResult = await client.callTool({
        name: 'github_events_read_by_id',
        arguments: { id: githubRef.id },
      })
      const stripeResult = await client.callTool({
        name: 'stripe_events_read_by_id',
        arguments: { id: stripeRef.id },
      })
      expect(githubResult.structuredContent).toMatchObject({ name: 'github.push' })
      expect(stripeResult.structuredContent).toMatchObject({ name: 'payment.failed' })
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

    const keeper = createEventKeeper({
      toolName: 'order_events_read_by_id',
      store: ttlStore,
    })
    const app = createMcpHonoApp()
    const mcpHandler = createMcpHandler(() => {
      const server = new McpServer({ name: 'ttl-server', version: '0.0.1' })
      registerReadTool(server, keeper)
      return server
    })
    app.all('/mcp', (c) => mcpHandler.fetch(c.req.raw))

    const ref = await keeper.keep({
      name: 'order.created',
      data: { orderId: 'ord_1' },
    })

    const { client, transport } = createHonoClient(app)
    await client.connect(transport)
    try {
      const active = await client.callTool({
        name: 'order_events_read_by_id',
        arguments: { id: ref.id },
      })
      expect(active.isError).toBeFalsy()

      now += 6_000
      const expired = await client.callTool({
        name: 'order_events_read_by_id',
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
    const mcpHandler = createMcpHandler(({ authInfo }) => {
      const tenantId = authInfo?.clientId ?? 'anonymous'
      const keeper = createEventKeeper({
        toolName: 'tenant_events_read_by_id',
        store: scopeStore(tenantId),
      })
      const server = new McpServer({ name: 'tenant-server', version: '0.0.1' })
      registerReadTool(server, keeper)
      return server
    })

    app.all('/mcp', (c) => {
      const tenant = c.req.header('x-tenant-id') ?? 'anonymous'
      return mcpHandler.fetch(c.req.raw, {
        authInfo: { token: 'test', clientId: tenant, scopes: [] },
      })
    })

    const keeperA = createEventKeeper({
      toolName: 'tenant_events_read_by_id',
      store: scopeStore('tenant-a'),
    })
    const refA = await keeperA.keep({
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
        name: 'tenant_events_read_by_id',
        arguments: { id: refA.id },
      })
      expect(okA.isError).toBeFalsy()
      expect(okA.structuredContent).toMatchObject({ id: refA.id })

      const deniedB = await clientB.client.callTool({
        name: 'tenant_events_read_by_id',
        arguments: { id: refA.id },
      })
      expect(deniedB.isError).toBe(true)
    } finally {
      await Promise.all([clientA.client.close(), clientB.client.close()])
    }
  })
})
