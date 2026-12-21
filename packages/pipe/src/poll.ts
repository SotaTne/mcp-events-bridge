import {
  EVENTS_POLL_METHOD,
  PollEventsResultSchema,
  type PollEventsRequestParams,
  type PollEventsResult,
} from '@modelcontextprotocol/core/ext/events'
import type { Session } from './connection'
import { findEvent } from './find-event'
import { paramHeaders } from './param-headers'

export async function poll(
  { client, events }: Session,
  params: PollEventsRequestParams,
): Promise<PollEventsResult> {
  const event = await findEvent(events, params.name)
  const headers = paramHeaders(event, params.arguments)
  return client.request({ method: EVENTS_POLL_METHOD, params }, PollEventsResultSchema, {
    headers,
  })
}
