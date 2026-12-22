import type { EventPipe, WebhookParams } from '@mcp-events-bridge/pipe'
import type { ProtocolError } from '@modelcontextprotocol/client'
import {
  EventsError,
  type EventOccurrence,
  type SubscribeEventsResult,
} from '@modelcontextprotocol/client/ext/events'
import { createWebhookSecrets } from '../webhook/secrets'
import { withVerifiedWebhook } from '../webhook/with-verified-webhook'
import type { SubscriptionTarget, WebhookReceiving } from './types'
import { principalOfAddress, WEBHOOK_HOST_PATTERN, webhookAddress } from './webhook-address'

/** Webhook subscriptions and where they arrive. The server holds them. Nothing is kept here. */
export interface WebhookSubscriptions {
  /** Makes the subscription, or renews it if it exists. */
  start(
    pipe: Pick<EventPipe, 'webhook'>,
    principal: string,
    params: WebhookParams,
  ): Promise<SubscribeEventsResult>
  /** Ends the subscription. False when there is none. */
  stop(
    pipe: Pick<EventPipe, 'unsubscribeWebhook'>,
    principal: string,
    target: SubscriptionTarget,
  ): Promise<boolean>
  /** Stops receiving here. The subscriptions stay on the server. */
  close(): void
}

export function createWebhookSubscriptions(
  { inbox, masterSecret }: WebhookReceiving,
  deliver: (principal: string, event: EventOccurrence) => Promise<void>,
  onError: (error: Error) => void,
): WebhookSubscriptions {
  const secrets = createWebhookSecrets(masterSecret)

  // Attached at once rather than on subscribe, so that a process which never subscribed, or
  // has restarted, receives too.
  const detach = inbox.attach(WEBHOOK_HOST_PATTERN, (request) =>
    withVerifiedWebhook(request, secrets.forRequest(request), async (verified) => {
      if (verified.kind === 'event') {
        await deliver(principalOfAddress(request.url), verified.event)
      } else if (verified.kind === 'gap') {
        onError(new Error(`Webhook ${verified.subscriptionId} may have missed events`))
      } else {
        onError(new Error(`The server ended webhook ${verified.subscriptionId}`))
      }
    }),
  )

  return {
    async start(pipe, principal, params) {
      const url = await webhookAddress(principal, params)
      return pipe.webhook(params, { url, secret: await secrets.forUrl(url) })
    },
    async stop(pipe, principal, target) {
      try {
        await pipe.unsubscribeWebhook(target, await webhookAddress(principal, target))
        return true
      } catch (error) {
        if (isAbsent(error)) return false
        throw error
      }
    },
    close: detach,
  }
}

/** The server has no such subscription, or the event type cannot have one. */
function isAbsent(error: unknown): boolean {
  if (!(error instanceof Error) || !('code' in error)) return false
  const kind = EventsError.fromProtocolError(error as ProtocolError)?.kind
  return kind === 'notFound' || kind === 'unsupported'
}
