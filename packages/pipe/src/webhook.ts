import {
  EVENTS_SUBSCRIBE_METHOD,
  EVENTS_UNSUBSCRIBE_METHOD,
  SubscribeEventsResultSchema,
  UnsubscribeEventsResultSchema,
  type SubscribeEventsResult,
  type UnsubscribeEventsResult,
} from '@modelcontextprotocol/core/ext/events'
import type { ConnectedClient } from './connection'
import { findEventType } from './find-event-type'
import { encodeParamHeaders } from './param-headers'
import type { WebhookDestination, WebhookParams, SubscriptionTarget } from './types'

export async function subscribeWebhook(
  { client, events }: ConnectedClient,
  params: WebhookParams,
  { url, secret }: WebhookDestination,
): Promise<SubscribeEventsResult> {
  const eventType = await findEventType(events, params.name)
  const headers = encodeParamHeaders(eventType, params.arguments)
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
  { client, events }: ConnectedClient,
  target: SubscriptionTarget,
  url: string,
): Promise<UnsubscribeEventsResult> {
  const eventType = await findEventType(events, target.name)
  const headers = encodeParamHeaders(eventType, target.arguments)
  return client.request(
    {
      method: EVENTS_UNSUBSCRIBE_METHOD,
      params: { name: target.name, arguments: target.arguments, delivery: { url } },
    },
    UnsubscribeEventsResultSchema,
    { headers },
  )
}
