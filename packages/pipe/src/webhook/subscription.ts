import { generateWebhookSecret } from '@modelcontextprotocol/client/ext/events'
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
import type { PendingSecrets } from './secret-store'

export class WebhookBindError extends Error {
  readonly subscriptionId: string

  constructor(subscriptionId: string, cause: unknown) {
    super('Webhook granted but the verification key could not be stored', { cause })
    this.name = 'WebhookBindError'
    this.subscriptionId = subscriptionId
  }
}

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

// Owns the key's lifecycle: pending before the request, bound to the granted ID
// after it, and discarded when either step fails.
async function withPendingSecret<T extends { id: string }>(
  secrets: PendingSecrets,
  request: (secret: string) => Promise<T>,
): Promise<T> {
  const secret = generateWebhookSecret()
  await secrets.prepare(secret)
  let grant: T | undefined
  try {
    grant = await request(secret)
    await secrets.bind(grant.id, secret)
    return grant
  } catch (error) {
    const failure = grant ? new WebhookBindError(grant.id, error) : error
    try {
      await secrets.discard(secret)
    } catch (cleanupError) {
      throw new AggregateError([failure, cleanupError], 'Webhook setup and secret cleanup failed')
    }
    throw failure
  }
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
