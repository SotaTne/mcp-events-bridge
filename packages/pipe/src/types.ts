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
  /** Number of visible event descriptors across all pages. */
  eventCount: number
}

export type PushParams = Omit<SubscribeOptions, 'delivery'>
export type PushStream = Pick<EventSubscription, 'cursor' | 'cancel' | typeof Symbol.asyncIterator>

export type WebhookTarget = Pick<SubscribeEventsRequestParams, 'name' | 'arguments'>
export type WebhookParams = WebhookTarget &
  Partial<Pick<SubscribeEventsRequestParams, 'cursor' | 'maxAgeMs' | 'ttlMs'>>

export interface WebhookOptions {
  url: string
  /** Signs the deliveries. A Standard Webhooks secret: whsec_ and 24 to 64 bytes in base64. */
  secret: string
}

export interface WebhookOperations {
  subscribeWebhook(params: WebhookParams, options: WebhookOptions): Promise<SubscribeEventsResult>
  unsubscribeWebhook(target: WebhookTarget, url: string): Promise<UnsubscribeEventsResult>
}

/** Events operations for one caller. Each call opens and closes its own connection. */
export interface EventPipe extends WebhookOperations {
  checkConnection(): Promise<ConnectionCheck>
  list(params: ListEventsRequestParams): Promise<ListEventsResult>
  poll(params: PollEventsRequestParams): Promise<PollEventsResult>
  subscribePush(params: PushParams, signal?: AbortSignal): Promise<PushStream>
}
