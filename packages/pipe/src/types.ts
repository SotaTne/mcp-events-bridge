import type { ProtocolEra } from '@modelcontextprotocol/client'
import type { EventSubscription, SubscribeOptions } from '@modelcontextprotocol/client/ext/events'
import type {
  ListEventsRequestParams,
  ListEventsResult,
  PollEventsRequestParams,
  PollEventsResult,
  SubscribeEventsRequestParams,
  SubscribeEventsResult,
  UnsubscribeEventsResult,
} from '@modelcontextprotocol/core/ext/events'

export interface PipeOptions {
  fetch: (request: Request) => Promise<Response>
  onError: (error: Error) => void
}

export interface ConnectionCheck {
  protocolEra: ProtocolEra | undefined
  /** How many event types the caller can see, across all pages. */
  eventTypeCount: number
}

export type PushParams = Omit<SubscribeOptions, 'delivery'>
export type PushStream = Pick<EventSubscription, 'cursor' | 'cancel' | typeof Symbol.asyncIterator>

export type SubscriptionTarget = Pick<SubscribeEventsRequestParams, 'name' | 'arguments'>
export type WebhookParams = SubscriptionTarget &
  Partial<Pick<SubscribeEventsRequestParams, 'cursor' | 'maxAgeMs' | 'ttlMs'>>

export interface WebhookDestination {
  url: string
  /** Signs the deliveries. A Standard Webhooks secret: whsec_ and 24 to 64 bytes in base64. */
  secret: string
}

/** Events operations for one caller. Each call opens and closes its own connection. */
export interface EventPipe {
  checkConnection(): Promise<ConnectionCheck>
  list(params: ListEventsRequestParams): Promise<ListEventsResult>
  poll(params: PollEventsRequestParams): Promise<PollEventsResult>
  subscribePush(params: PushParams, signal?: AbortSignal): Promise<PushStream>
  subscribeWebhook(
    params: WebhookParams,
    destination: WebhookDestination,
  ): Promise<SubscribeEventsResult>
  unsubscribeWebhook(target: SubscriptionTarget, url: string): Promise<UnsubscribeEventsResult>
}
