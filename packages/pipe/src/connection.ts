import type { WebhookReceiver } from './webhook'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import type { EventsExtension } from '@modelcontextprotocol/server/ext/events'

// Only the Events extension is shared. The internal endpoint is never mounted.
export function createConnections(events: EventsExtension, onError: (error: Error) => void) {
  const info = { name: 'mcp-events-bridge', version: '0.0.1' }
  const handler = createMcpHandler(() => new McpServer(info, { extensions: [events] }))
  const endpoint = new URL('https://bridge.invalid/mcp')

  function open(authInfo: AuthInfo, webhook?: WebhookReceiver) {
    const route = webhook?.open()
    const receiver = route?.receiver ?? new EventsClientExtension()
    const client = new Client(info, {
      versionNegotiation: { mode: 'auto' },
      extensions: [receiver],
    })
    client.onerror = onError
    const transport = new StreamableHTTPClientTransport(endpoint, {
      fetch: (input, init) => handler.fetch(new Request(input, init), { authInfo }),
    })
    return {
      client,
      receiver,
      connect: () => client.connect(transport),
      close: async () => {
        try {
          await client.close()
        } finally {
          route?.remove()
        }
      },
    }
  }

  async function once<T>(auth: AuthInfo, run: (pipe: ReturnType<typeof open>) => Promise<T>) {
    const pipe = open(auth)
    try {
      await pipe.connect()
      return await run(pipe)
    } finally {
      await pipe.close()
    }
  }

  return { open, once }
}
export type Connections = ReturnType<typeof createConnections>
