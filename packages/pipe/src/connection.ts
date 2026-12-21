import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'

export function createConnections(
  fetchRequest: (request: Request) => Promise<Response>,
  onError: (error: Error) => void,
) {
  const info = { name: 'mcp-events-bridge', version: '0.0.1' }
  const endpoint = new URL('https://bridge.invalid/mcp')

  function open() {
    const receiver = new EventsClientExtension()
    const client = new Client(info, {
      versionNegotiation: { mode: 'auto' },
      extensions: [receiver],
    })
    client.onerror = onError
    const transport = new StreamableHTTPClientTransport(endpoint, {
      fetch: (input, init) => fetchRequest(new Request(input, init)),
    })
    return {
      client,
      receiver,
      connect: () => client.connect(transport),
      close: () => client.close(),
    }
  }

  async function once<T>(
    run: (pipe: Pick<ReturnType<typeof open>, 'client' | 'receiver'>) => Promise<T>,
  ) {
    const pipe = open()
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
