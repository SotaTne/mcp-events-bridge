import {
  EVENTS_POLL_METHOD,
  PollEventsResultSchema,
  type PollEventsRequestParams,
} from '@modelcontextprotocol/core/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { Connections } from './connection'
import { buildMcpParamHeaders, scanXMcpHeaderDeclarations } from './param-headers'

export function createPoll({ once }: Pick<Connections, 'once'>) {
  return (params: PollEventsRequestParams, auth: AuthInfo) =>
    once(auth, async ({ client, receiver }) => {
      const { events } = await receiver.list()
      const event = events.find(({ name }) => name === params.name)
      const declarations = scanXMcpHeaderDeclarations(event?.inputSchema)
      const headers = buildMcpParamHeaders(declarations, params.arguments)
      return client.request({ method: EVENTS_POLL_METHOD, params }, PollEventsResultSchema, {
        headers,
      })
    })
}
