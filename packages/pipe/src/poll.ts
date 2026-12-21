import {
  EVENTS_POLL_METHOD,
  PollEventsResultSchema,
  type PollEventsRequestParams,
  type PollEventsResult,
} from '@modelcontextprotocol/core/ext/events'
import type { Connections } from './connection'
import { eventHeaders } from './param-headers'

type Poll = (params: PollEventsRequestParams) => Promise<PollEventsResult>

export function createPoll(once: Connections['once']): Poll {
  return (params: PollEventsRequestParams) =>
    once(async ({ client, receiver }) => {
      const headers = await eventHeaders(receiver, params)
      return client.request({ method: EVENTS_POLL_METHOD, params }, PollEventsResultSchema, {
        headers,
      })
    })
}
