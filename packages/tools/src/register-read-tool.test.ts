import { createEventKeeper } from '@mcp-events-polyfill/core'
import { Client } from '@modelcontextprotocol/client'
import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server'
import { describe, expect, it } from 'vitest'
import { READ_TOOL_DESCRIPTION, registerReadTool } from './register-read-tool'

async function connectPair(server: McpServer) {
  const client = new Client({ name: 'test-client', version: '0.0.1' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  return {
    client,
    async close() {
      await Promise.all([client.close(), server.close()])
    },
  }
}

describe('registerReadTool', () => {
  it('registers the read tool with read-only annotations and returns content + structuredContent', async () => {
    const keeper = createEventKeeper({ toolName: 'github_events_read_by_id' })
    const server = new McpServer({ name: 'test-server', version: '0.0.1' })
    registerReadTool(server, keeper)

    const ref = await keeper.keep({
      name: 'github.push',
      data: { repo: 'example/repo', ref: 'refs/heads/main' },
      eventId: 'delivery_1',
    })

    const conn = await connectPair(server)
    try {
      const listed = await conn.client.listTools()
      const tool = listed.tools.find((t) => t.name === 'github_events_read_by_id')
      expect(tool).toBeDefined()
      expect(tool?.description).toBe(READ_TOOL_DESCRIPTION)
      expect(tool?.annotations).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      })

      const first = await conn.client.callTool({
        name: 'github_events_read_by_id',
        arguments: { id: ref.id },
      })
      expect(first.isError).toBeFalsy()
      expect(first.structuredContent).toMatchObject({
        refId: ref.id,
        name: 'github.push',
        eventId: 'delivery_1',
        data: { repo: 'example/repo', ref: 'refs/heads/main' },
      })
      const textBlock = first.content[0]
      expect(textBlock?.type).toBe('text')
      if (textBlock?.type === 'text') {
        expect(JSON.parse(textBlock.text)).toEqual(first.structuredContent)
      }

      // Calling again does not delete the event
      const second = await conn.client.callTool({
        name: 'github_events_read_by_id',
        arguments: { id: ref.id },
      })
      expect(second.isError).toBeFalsy()
      expect(second.structuredContent).toEqual(first.structuredContent)
    } finally {
      await conn.close()
    }
  })

  it('registers distinct toolName matching EventRef.tool and returns isError for missing IDs', async () => {
    const keeper = createEventKeeper({ toolName: 'stripe_events_read_by_id' })
    const server = new McpServer({ name: 'test-server', version: '0.0.1' })
    registerReadTool(server, keeper)

    const conn = await connectPair(server)
    try {
      const listed = await conn.client.listTools()
      expect(listed.tools.map((t) => t.name)).toEqual(['stripe_events_read_by_id'])

      const missing = await conn.client.callTool({
        name: 'stripe_events_read_by_id',
        arguments: { id: 'evt_does_not_exist' },
      })
      expect(missing.isError).toBe(true)
      expect(missing.content[0]).toEqual({
        type: 'text',
        text: 'Event not found or expired.',
      })
    } finally {
      await conn.close()
    }
  })

  it('1 つのサーバーに 2 つ登録でき、それぞれが自分の預かったイベントを読む', async () => {
    const github = createEventKeeper({ toolName: 'github_events_read_by_id' })
    const stripe = createEventKeeper({ toolName: 'stripe_events_read_by_id' })
    const server = new McpServer({ name: 'test-server', version: '0.0.1' })
    registerReadTool(server, github)
    registerReadTool(server, stripe)
    const pushed = await github.keep({ name: 'github.push', data: {} })
    const failed = await stripe.keep({ name: 'payment.failed', data: {} })

    const { client, close } = await connectPair(server)
    const read = ({ id, tool }: typeof pushed) => client.callTool({ name: tool, arguments: { id } })
    try {
      expect(await read(pushed)).toMatchObject({ structuredContent: { name: 'github.push' } })
      expect(await read(failed)).toMatchObject({ structuredContent: { name: 'payment.failed' } })
      expect(await read({ ...pushed, tool: failed.tool })).toMatchObject({ isError: true })
    } finally {
      await close()
    }
  })
})
