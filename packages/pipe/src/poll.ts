import {
  EVENTS_POLL_METHOD,
  PollEventsResultSchema,
  type PollEventsRequestParams,
  type PollEventsResult,
} from '@modelcontextprotocol/core/ext/events'
import type { ConnectedClient } from './connection'
import { findEventType } from './find-event-type'
import { paramHeaders } from './param-headers'

export async function poll(
  { client, events }: ConnectedClient,
  params: PollEventsRequestParams,
): Promise<PollEventsResult> {
  const event = await findEventType(events, params.name)
  const headers = paramHeaders(event, params.arguments)
  return client.request({ method: EVENTS_POLL_METHOD, params }, PollEventsResultSchema, {
    headers,
  })
}
