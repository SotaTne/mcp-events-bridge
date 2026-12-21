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
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { Connections } from '../connection'
import { eventHeaders } from '../param-headers'
import type { WebhookSecretStore } from './secrets'

type Target = Pick<SubscribeEventsRequestParams, 'name' | 'arguments'>
type Params = Target & Partial<Pick<SubscribeEventsRequestParams, 'cursor' | 'maxAgeMs' | 'ttlMs'>>

interface WebhookOperations {
  webhook(
    params: Params,
    auth: AuthInfo,
    options: { url: string; secrets: WebhookSecretStore },
  ): Promise<SubscribeEventsResult>
  unsubscribeWebhook(target: Target, auth: AuthInfo, url: string): Promise<UnsubscribeEventsResult>
}

export function createWebhookOperations(once: Connections['once']): WebhookOperations {
  return {
    webhook(params, auth, { url, secrets }) {
      return once(auth, async ({ client, receiver }) => {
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
    unsubscribeWebhook(target, auth, url) {
      return once(auth, async ({ client, receiver }) => {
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
