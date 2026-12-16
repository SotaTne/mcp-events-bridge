import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import type { ServerExtension } from '@modelcontextprotocol/server'

import type { EventsClientExtension } from '../src/index'

export const HOOK = 'https://hooks.example.com/mcp'

/** A server and a 2.5 `Client` with `events` in its extensions, connected over HTTP in memory. */
export async function connect(server: ServerExtension, events: EventsClientExtension) {
  const handler = createMcpHandler(
    () => new McpServer({ name: 'events-test', version: '1.0.0' }, { extensions: [server] }),
  )
  const client = new Client(
    { name: 'events-test-client', version: '1.0.0' },
    { versionNegotiation: { mode: 'auto' }, extensions: [events] },
  )
  const transport = new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
    fetch: (input, init) => handler.fetch(new Request(input, init)),
  })
  await client.connect(transport)
  return client
}

/** A server's `webhookSender` that POSTs to `events`' webhook handler instead of the network. */
export function deliverTo(events: () => EventsClientExtension) {
  return async (request: {
    url: string
    headers: Readonly<Record<string, string>>
    body: string
  }) => {
    const response = await events().createWebhookHandler()(
      new Request(request.url, { method: 'POST', headers: request.headers, body: request.body }),
    )
    return { status: response.status, body: await response.text() }
  }
}
