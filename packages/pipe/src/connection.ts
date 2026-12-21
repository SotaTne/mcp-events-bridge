import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'

interface Session {
  client: Client
  receiver: EventsClientExtension
}

interface Connection extends Session {
  connect(): Promise<void>
  close(): Promise<void>
}

type Operation<T> = (session: Session) => Promise<T>

export interface Connections {
  open(): Connection
  once<T>(run: Operation<T>): Promise<T>
}

export function createConnections(
  fetchRequest: (request: Request) => Promise<Response>,
  onError: (error: Error) => void,
): Connections {
  const info = { name: 'mcp-events-bridge', version: '0.0.1' }
  const endpoint = new URL('https://bridge.invalid/mcp')

  function open(): Connection {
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

  async function once<T>(run: Operation<T>): Promise<T> {
    const connection = open()
    try {
      await connection.connect()
      return await run(connection)
    } finally {
      await connection.close()
    }
  }

  return { open, once }
}
