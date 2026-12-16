import { createBridge, formatEventRef } from '@mcp-events-bridge/core'
import { registerTools } from '@mcp-events-bridge/tools'
import { EventsClientExtension } from '@mcp-events-bridge/webhook-client'
import { EventsExtension } from '@mcp-events-bridge/webhook-server'
import type { WebhookSendRequest } from '@mcp-events-bridge/webhook-server'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { createMcpHonoApp } from '@modelcontextprotocol/hono'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { describe, expect, it } from 'vitest'
import * as z from 'zod/v4'

const UPSTREAM = 'https://upstream.example.com/mcp'
const BRIDGE = 'https://bridge.example.com'

// Routes each request to the app serving its host, with the Host header a server would see,
// instead of the network.
function network(apps: Record<string, { fetch(request: Request): Response | Promise<Response> }>) {
  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : new Request(input, init)
    const { host } = new URL(request.url)
    const app = apps[host]
    if (app === undefined) throw new TypeError(`fetch failed: no app at ${request.url}`)
    const headers = new Headers(request.headers)
    headers.set('host', host)
    return app.fetch(new Request(request, { headers }))
  }
}

describe('integration: MCP Events webhook into the bridge', () => {
  it('receives an upstream event by webhook, publishes it, and an agent fetches it by reference', async () => {
    const apps: Parameters<typeof network>[0] = {}
    const fetch = network(apps)

    // An upstream MCP server that emits events through webhook-server.
    const upstreamEvents = new EventsExtension({
      webhookTtlMs: 60_000,
      getPrincipal: () => 'bridge',
      webhookSender: async (request: WebhookSendRequest) => {
        const response = await fetch(request.url, {
          method: 'POST',
          headers: request.headers,
          body: request.body,
        })
        return { status: response.status, body: await response.text() }
      },
    })
    const issueOpened = upstreamEvents.registerEvent('issue.opened', {
      emitOnly: true,
      inputSchema: z.object({}),
      payloadSchema: z.object({ repo: z.string(), title: z.string() }),
    })
    const upstream = createMcpHandler(
      () => new McpServer({ name: 'upstream', version: '0.0.1' }, { extensions: [upstreamEvents] }),
    )
    apps['upstream.example.com'] = upstream

    // The bridge app: subscribes upstream through webhook-client, receives the webhook at /hooks,
    // and serves the fetch tool at /mcp.
    const bridge = createBridge({ toolName: 'upstream_events_fetch' })
    const events = new EventsClientExtension({ webhook: { url: `${BRIDGE}/hooks` } })
    const app = createMcpHonoApp({ allowedHosts: ['bridge.example.com'] })
    const receive = events.createWebhookHandler()
    app.post('/hooks', (c) => receive(c.req.raw))
    const tools = createMcpHandler(() => {
      const server = new McpServer({ name: 'bridge', version: '0.0.1' })
      registerTools(server, bridge)
      return server
    })
    app.all('/mcp', (c) => tools.fetch(c.req.raw))
    apps['bridge.example.com'] = app

    const upstreamClient = new Client(
      { name: 'bridge', version: '0.0.1' },
      { versionNegotiation: { mode: 'auto' }, extensions: [events] },
    )
    await upstreamClient.connect(new StreamableHTTPClientTransport(new URL(UPSTREAM), { fetch }))
    const agent = new Client({ name: 'agent', version: '0.0.1' })
    await agent.connect(new StreamableHTTPClientTransport(new URL(`${BRIDGE}/mcp`), { fetch }))

    try {
      const subscription = await events.subscribe<{ repo: string; title: string }>({
        name: 'issue.opened',
      })
      expect(subscription.deliveryMode).toBe('webhook')

      await issueOpened.emit({ data: { repo: 'example/repo', title: 'Crash on start' } })
      const { value: event } = await subscription[Symbol.asyncIterator]().next()
      const ref = await bridge.publish({ name: event.name, data: event.data })
      expect(formatEventRef(ref)).toBe(
        `[mcp-events:upstream_events_fetch] issue.opened id=${ref.id}`,
      )

      const result = await agent.callTool({
        name: 'upstream_events_fetch',
        arguments: { id: ref.id },
      })
      expect(result.isError).toBeFalsy()
      expect(result.structuredContent).toMatchObject({
        id: ref.id,
        name: 'issue.opened',
        data: { repo: 'example/repo', title: 'Crash on start' },
      })

      await subscription.cancel()
    } finally {
      await Promise.all([upstreamClient.close(), agent.close()])
    }
  })
})
