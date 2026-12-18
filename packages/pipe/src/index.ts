import {
  EVENTS_POLL_METHOD,
  PollEventsResultSchema,
  type PollEventsRequestParams,
  type ListEventsRequestParams,
} from '@modelcontextprotocol/core/ext/events'

import { Client, ProtocolError, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import {
  EventsClientExtension,
  type SubscribeOptions,
} from '@modelcontextprotocol/client/ext/events'
import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import type { EventsExtension } from '@modelcontextprotocol/server/ext/events'

import { buildMcpParamHeaders, scanXMcpHeaderDeclarations } from './param-headers'

// Only the Events extension is shared. The internal endpoint is never mounted.
export function createEventPipe(events: EventsExtension, onError: (error: Error) => void) {
  const info = { name: 'mcp-events-bridge', version: '0.0.1' }
  const handler = createMcpHandler(() => new McpServer(info, { extensions: [events] }))
  const endpoint = new URL('https://bridge.invalid/mcp')

  // Input schemas belong to the shared registry. Auth and delivery modes vary per call.
  const declarations = new Map<string, ReturnType<typeof scanXMcpHeaderDeclarations>>()
  async function list(receiver: EventsClientExtension, params: ListEventsRequestParams = {}) {
    const page = await receiver.list(params)
    if (params.cursor === undefined) declarations.clear()
    for (const event of page.events) {
      const fields = scanXMcpHeaderDeclarations(event.inputSchema)
      if (fields.length) declarations.set(event.name, fields)
      else declarations.delete(event.name)
    }
    return page
  }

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
    check: (auth: AuthInfo) =>
      once(auth, async ({ client, receiver }) => {
        const page = await list(receiver)
        return { protocolEra: client.getProtocolEra(), eventCount: page.events.length }
      }),
    list: (params: ListEventsRequestParams, auth: AuthInfo) =>
      once(auth, (p) => list(p.receiver, params)),
    poll: (params: PollEventsRequestParams, auth: AuthInfo) =>
      once(auth, async ({ client, receiver }) => {
        const send = (headers?: Record<string, string>) =>
          client.request({ method: EVENTS_POLL_METHOD, params }, PollEventsResultSchema, {
            headers,
          })
        const headers = () =>
          buildMcpParamHeaders(declarations.get(params.name) ?? [], params.arguments)
        const initial = headers()
        try {
          return await send(initial)
        } catch (error) {
          // The SDK rejects missing mirrored headers before dispatching the poll.
          if (!(error instanceof ProtocolError) || error.code !== -32020) throw error
          await list(receiver)
          const refreshed = headers()
          if (JSON.stringify(initial) === JSON.stringify(refreshed)) throw error
          return send(refreshed)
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
