import {
  EVENTS_POLL_METHOD,
  PollEventsResultSchema,
  type PollEventsRequestParams,
} from '@modelcontextprotocol/core/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { Connections } from './connection'
import { eventHeaders } from './headers'

export function createPoll({ once }: Pick<Connections, 'once'>) {
  return (params: PollEventsRequestParams, auth: AuthInfo) =>
    once(auth, async ({ client, receiver }) => {
      const headers = await eventHeaders(receiver, params)
      return client.request({ method: EVENTS_POLL_METHOD, params }, PollEventsResultSchema, {
        headers,
      })
    })
}
