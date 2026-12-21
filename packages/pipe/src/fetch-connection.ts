import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import type { Connect } from './connection'

const info = { name: 'mcp-events-bridge', version: '0.0.1' }
// Requests never leave the process by this URL: the fetch callback routes them.
const endpoint = new URL('https://bridge.invalid/mcp')

/** Connects one SDK client whose requests go through the given fetch. */
export function connectThrough(
  fetchRequest: (request: Request) => Promise<Response>,
  onError: (error: Error) => void,
): Connect {
  return async (signal) => {
    signal?.throwIfAborted()
    const events = new EventsClientExtension()
    const client = new Client(info, { versionNegotiation: { mode: 'auto' }, extensions: [events] })
    client.onerror = onError
    const transport = new StreamableHTTPClientTransport(endpoint, {
      fetch: (input, init) => fetchRequest(new Request(input, init)),
    })

    let closing: Promise<void> | undefined
    const close = (): Promise<void> => (closing ??= client.close())
    const abort = (): void => void close().catch(onError)

    signal?.addEventListener('abort', abort, { once: true })
    try {
      await client.connect(transport)
      signal?.throwIfAborted()
    } catch (error) {
      await close()
      throw error
    } finally {
      signal?.removeEventListener('abort', abort)
    }
    return { client, events, close }
  }
}
