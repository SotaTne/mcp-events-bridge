import {
  EVENTS_SUBSCRIBE_METHOD,
  EVENTS_UNSUBSCRIBE_METHOD,
  SubscribeEventsResultSchema,
  UnsubscribeEventsResultSchema,
  type SubscribeEventsResult,
  type UnsubscribeEventsResult,
} from '@modelcontextprotocol/core/ext/events'
import type { Session } from '../connection'
import { eventHeaders } from '../param-headers'
import type { WebhookOptions, WebhookParams, WebhookTarget } from '../event-pipe'
import { withPendingSecret } from './pending-secret'

export async function subscribeWebhook(
  { client, receiver }: Session,
  params: WebhookParams,
  { url, secrets }: WebhookOptions,
): Promise<SubscribeEventsResult> {
  const headers = await eventHeaders(receiver, params)
  return withPendingSecret(secrets, (secret) =>
    client.request(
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
    ),
  )
}

export async function unsubscribeWebhook(
  { client, receiver }: Session,
  target: WebhookTarget,
  url: string,
): Promise<UnsubscribeEventsResult> {
  const headers = await eventHeaders(receiver, target)
  return client.request(
    {
      method: EVENTS_UNSUBSCRIBE_METHOD,
      params: { name: target.name, arguments: target.arguments, delivery: { url } },
    },
    UnsubscribeEventsResultSchema,
    { headers },
  )
}
