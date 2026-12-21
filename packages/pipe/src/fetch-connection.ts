import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import type { Connection } from './connection'

const info = { name: 'mcp-events-bridge', version: '0.0.1' }
// Requests never leave the process by this URL: the fetch callback routes them.
const endpoint = new URL('https://bridge.invalid/mcp')

/** One SDK client whose requests go through the given fetch. */
export class FetchConnection implements Connection {
  readonly receiver = new EventsClientExtension()
  readonly client = new Client(info, {
    versionNegotiation: { mode: 'auto' },
    extensions: [this.receiver],
  })
  readonly #transport: StreamableHTTPClientTransport

  constructor(
    fetchRequest: (request: Request) => Promise<Response>,
    onError: (error: Error) => void,
  ) {
    this.client.onerror = onError
    this.#transport = new StreamableHTTPClientTransport(endpoint, {
      fetch: (input, init) => fetchRequest(new Request(input, init)),
    })
  }

  connect(): Promise<void> {
    return this.client.connect(this.#transport)
  }

  close(): Promise<void> {
    return this.client.close()
  }
}
