import {
  EVENTS_POLL_METHOD,
  PollEventsResultSchema,
  type PollEventsRequestParams,
  type PollEventsResult,
} from '@modelcontextprotocol/core/ext/events'
import type { Session } from './connection'
import { eventHeaders } from './param-headers'

export async function poll(
  { client, receiver }: Session,
  params: PollEventsRequestParams,
): Promise<PollEventsResult> {
  const headers = await eventHeaders(receiver, params)
  return client.request({ method: EVENTS_POLL_METHOD, params }, PollEventsResultSchema, {
    headers,
  })
}
