import {
  EVENTS_POLL_METHOD,
  PollEventsResultSchema,
  type PollEventsRequestParams,
  type ListEventsRequestParams,
} from '@modelcontextprotocol/core/ext/events'
import { ProtocolError } from '@modelcontextprotocol/client'
import { paramHeaders } from './param-headers'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import {
  EventsClientExtension,
  type SubscribeOptions,
} from '@modelcontextprotocol/client/ext/events'
import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import type { EventsExtension } from '@modelcontextprotocol/server/ext/events'

// Only the Events extension is shared. The internal endpoint is never mounted.
export function createEventPipe(events: EventsExtension, onError: (error: Error) => void) {
  const info = { name: 'mcp-events-bridge', version: '0.0.1' }
  const handler = createMcpHandler(() => new McpServer(info, { extensions: [events] }))
  const endpoint = new URL('https://bridge.invalid/mcp')

  function open(authInfo: AuthInfo) {
    const receiver = new EventsClientExtension()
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
      close: () => client.close(),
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

  return {
    list: (params: ListEventsRequestParams, auth: AuthInfo) =>
      once(auth, (p) => p.receiver.list(params)),
    poll: (params: PollEventsRequestParams, auth: AuthInfo) =>
      once(auth, async ({ client, receiver }) => {
        const send = (headers?: Record<string, string>) =>
          client.request({ method: EVENTS_POLL_METHOD, params }, PollEventsResultSchema, {
            headers,
          })
        try {
          return await send()
        } catch (error) {
          // The SDK rejects missing mirrored headers before dispatching the poll.
          if (!(error instanceof ProtocolError) || error.code !== -32020) throw error
          const page = await receiver.list()
          const schema = page.events.find((e) => e.name === params.name)?.inputSchema
          if (!schema) throw error
          return send(paramHeaders(schema, params.arguments))
        }
      }),
    async subscribe(
      params: Omit<SubscribeOptions, 'delivery'>,
      auth: AuthInfo,
      signal?: AbortSignal,
    ) {
      const pipe = open(auth)
      let closing: Promise<void> | undefined
      function close() {
        signal?.removeEventListener('abort', abort)
        return (closing ??= pipe.close())
      }
      function abort() {
        void close().catch(onError)
      }
      try {
        signal?.throwIfAborted()
        signal?.addEventListener('abort', abort, { once: true })
        await pipe.connect()
        const stream = await pipe.receiver.subscribe({ ...params, delivery: 'push' })
        signal?.throwIfAborted()
        return {
          get cursor() {
            return stream.cursor
          },
          async cancel() {
            try {
              await stream.cancel()
            } finally {
              await close()
            }
          },
          async *[Symbol.asyncIterator]() {
            try {
              yield* stream
            } finally {
              await close()
            }
          },
        }
      } catch (error) {
        await close()
        throw error
      }
    },
  }
}
