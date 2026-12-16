import { Client } from '@modelcontextprotocol/client'
import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server'
import { describe, expect, it } from 'vitest'
import { createBridge, createMemoryStore, formatEventRef } from '../src/index'

describe('mcp-events-bridge', () => {
  it('supports combined publish, formatEventRef, registerTools, and MCP fetch end-to-end', async () => {
    const store = createMemoryStore()
    const bridge = createBridge({ store, toolName: 'github_events_fetch' })
    const server = new McpServer({ name: 'combined-server', version: '0.0.1' })
    bridge.registerTools(server)

    const ref = await bridge.publish({
      name: 'github.push',
      data: { ref: 'refs/heads/main' },
    })

    expect(formatEventRef(ref)).toBe(`[mcp-events:github_events_fetch] github.push id=${ref.id}`)

    const client = new Client({ name: 'test-client', version: '0.0.1' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])

    try {
      const result = await client.callTool({
        name: 'github_events_fetch',
        arguments: { id: ref.id },
      })
      expect(result.isError).toBeFalsy()
      expect(result.structuredContent).toMatchObject({
        id: ref.id,
        name: 'github.push',
        data: { ref: 'refs/heads/main' },
      })
      await expect(bridge.fetch(ref.id)).resolves.toEqual(result.structuredContent)
    } finally {
      await Promise.all([client.close(), server.close()])
    }
  })
})
