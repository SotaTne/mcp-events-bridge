import { generateWebhookSecret } from '@modelcontextprotocol/client/ext/events'
import {
  EVENTS_SUBSCRIBE_METHOD,
  EVENTS_UNSUBSCRIBE_METHOD,
  SubscribeEventsResultSchema,
  UnsubscribeEventsResultSchema,
  type SubscribeEventsRequestParams,
  type SubscribeEventsResult,
  type UnsubscribeEventsResult,
} from '@modelcontextprotocol/core/ext/events'
import type { Connections } from '../connection'
import { eventHeaders } from '../param-headers'
import type { WebhookSecretStore } from './secrets'

export type WebhookTarget = Pick<SubscribeEventsRequestParams, 'name' | 'arguments'>
export type WebhookParams = WebhookTarget &
  Partial<Pick<SubscribeEventsRequestParams, 'cursor' | 'maxAgeMs' | 'ttlMs'>>

export interface WebhookOptions {
  url: string
  secrets: WebhookSecretStore
}

export interface WebhookOperations {
  webhook(params: WebhookParams, options: WebhookOptions): Promise<SubscribeEventsResult>
  unsubscribeWebhook(target: WebhookTarget, url: string): Promise<UnsubscribeEventsResult>
}

export function createWebhookOperations(once: Connections['once']): WebhookOperations {
  return {
    webhook(params, { url, secrets }) {
      return once(async ({ client, receiver }) => {
        const headers = await eventHeaders(receiver, params)
        const secret = generateWebhookSecret()
        await secrets.prepare(secret)
        try {
          const result = await client.request(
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
          await secrets.bind(result.id, secret)
          return result
        } catch (error) {
          await secrets.discard(secret)
          throw error
        }
      })
    },
    unsubscribeWebhook(target, url) {
      return once(async ({ client, receiver }) => {
        const headers = await eventHeaders(receiver, target)
        return client.request(
          {
            method: EVENTS_UNSUBSCRIBE_METHOD,
            params: { name: target.name, arguments: target.arguments, delivery: { url } },
          },
          UnsubscribeEventsResultSchema,
          { headers },
        )
      })
    },
  }
}
