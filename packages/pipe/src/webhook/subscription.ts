import {
  EVENTS_SUBSCRIBE_METHOD,
  EVENTS_UNSUBSCRIBE_METHOD,
  SubscribeEventsResultSchema,
  UnsubscribeEventsResultSchema,
  type SubscribeEventsResult,
  type UnsubscribeEventsResult,
} from '@modelcontextprotocol/core/ext/events'
import type { Session } from '../connection'
import { findEvent } from '../find-event'
import { paramHeaders } from '../param-headers'
import type { WebhookOptions, WebhookParams, WebhookTarget } from '../event-pipe'

export async function webhook(
  { client, events }: Session,
  params: WebhookParams,
  { url, secret }: WebhookOptions,
): Promise<SubscribeEventsResult> {
  const event = await findEvent(events, params.name)
  const headers = paramHeaders(event, params.arguments)
  return client.request(
    {
      method: EVENTS_SUBSCRIBE_METHOD,
      params: {
        ...params,
        cursor: params.cursor ?? null,
        delivery: { mode: 'webhook', url, secret },
      },
    },
    SubscribeEventsResultSchema,
    { headers },
  )
}

export async function unsubscribeWebhook(
  { client, events }: Session,
  target: WebhookTarget,
  url: string,
): Promise<UnsubscribeEventsResult> {
  const event = await findEvent(events, target.name)
  const headers = paramHeaders(event, target.arguments)
  return client.request(
    {
      method: EVENTS_UNSUBSCRIBE_METHOD,
      params: { name: target.name, arguments: target.arguments, delivery: { url } },
    },
    UnsubscribeEventsResultSchema,
    { headers },
  )
}
