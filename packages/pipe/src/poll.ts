import {
  EVENTS_POLL_METHOD,
  PollEventsResultSchema,
  type PollEventsRequestParams,
  type ListEventsRequestParams,
} from '@modelcontextprotocol/core/ext/events'

import { ProtocolError } from '@modelcontextprotocol/client'
import type { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { Connections } from './connection'
import { buildMcpParamHeaders, scanXMcpHeaderDeclarations } from './param-headers'

export function createPolling({ once }: Connections) {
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

  return {
    list,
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
  }
}
