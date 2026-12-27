import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import type { Connector } from './connection'

const clientInfo = { name: 'mcp-events-polyfill', version: '0.0.1' }
// Requests never leave the process by this URL: the fetch callback routes them.
const endpoint = new URL('https://mcp-events-polyfill.invalid/mcp')

/** Creates a connector whose SDK client sends its requests through the given fetch. */
export function createFetchConnector(
  fetchRequest: (request: Request) => Promise<Response>,
  onError: (error: Error) => void,
): Connector {
  return async (signal) => {
    signal?.throwIfAborted()
    const events = new EventsClientExtension()
    // Binds events to this client. The client does not expose it, so it is returned too.
    const client = new Client(clientInfo, {
      versionNegotiation: { mode: 'auto' },
      extensions: [events],
    })
    client.onerror = onError
    const transport = new StreamableHTTPClientTransport(endpoint, {
      fetch: (input, init) => fetchRequest(new Request(input, init)),
      // Credentials are the fetch callback's job. With a provider the SDK takes a 401 as final,
      // where it would otherwise reopen a push stream with the same credentials forever.
      authProvider: { token: async () => undefined },
    })

    let closing: Promise<void> | undefined
    const close = (): Promise<void> => (closing ??= client.close())
    // Closes a client nobody will receive. Both the abort and the failure
    // path call it, so a close failure is reported once and the cause kept.
    let discarding: Promise<void> | undefined
    const discard = (): Promise<void> => (discarding ??= close().catch(onError))
    const abort = (): void => void discard()

    signal?.addEventListener('abort', abort, { once: true })
    try {
      await client.connect(transport)
      signal?.throwIfAborted()
    } catch (error) {
      await discard()
      throw error
    } finally {
      signal?.removeEventListener('abort', abort)
    }
    return { client, events, close }
  }
}
