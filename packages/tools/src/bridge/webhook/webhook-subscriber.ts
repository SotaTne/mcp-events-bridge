import { createEventPipe } from '@mcp-events-bridge/pipe'
import { ProtocolError } from '@modelcontextprotocol/client'
import { EventsError, type EventOccurrence } from '@modelcontextprotocol/client/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { WebhookSender } from '@modelcontextprotocol/server/ext/events'
import { createWebhookRouter } from '../../webhook/router'
import { deriveWebhookSecrets } from '../../webhook/secrets'
import { createWebhookSender } from '../../webhook/sender'
import { withVerifiedWebhook } from '../../webhook/with-verified-webhook'
import type { SubscribeParams, SubscriptionEnd, SubscriptionTarget } from '../types'
import { subscriptionOf, WEBHOOK_URL_HOSTS, webhookUrlOf } from './webhook-url'

interface WebhookSubscriberOptions {
  fetch: (request: Request, authInfo: AuthInfo | undefined) => Promise<Response>
  masterSecret: string
  deliver: (principal: string, event: EventOccurrence) => Promise<void>
  reportEnd: (end: SubscriptionEnd) => void
  onError: (error: Error) => void
}

/**
 * Has the server send events to URLs that only reach this bridge. The server remembers the
 * subscriptions and nothing is kept here, so any process with the same master secret can go
 * on with them.
 */
export function createWebhookSubscriber({
  fetch,
  masterSecret,
  deliver,
  reportEnd,
  onError,
}: WebhookSubscriberOptions) {
  const secrets = deriveWebhookSecrets(masterSecret)
  const router = createWebhookRouter()
  router.attach(WEBHOOK_URL_HOSTS, receive)

  function createCallerPipe(authInfo: AuthInfo | undefined) {
    return createEventPipe({ fetch: (request) => fetch(request, authInfo), onError })
  }

  function receive(request: Request): Promise<Response> {
    return withVerifiedWebhook(request, secrets.forRequest(request), async (verified) => {
      const { principal, target } = subscriptionOf(request.url)
      if (verified.kind === 'event') {
        try {
          await deliver(principal, verified.event)
        } catch (error) {
          onError(error as Error)
          throw error // The server sends the event again.
        }
      } else if (verified.kind === 'gap') {
        onError(new Error(`Some ${target.name} events may have been missed`))
      } else {
        reportEnd({ principal, ...target, reason: 'terminated', error: verified.error })
      }
    })
  }

  async function subscribe(
    principal: string,
    params: SubscribeParams,
    authInfo: AuthInfo | undefined,
  ): Promise<{ expiresAt: Date | null }> {
    const url = await webhookUrlOf(principal, params)
    const secret = await secrets.forUrl(url)
    const pipe = createCallerPipe(authInfo)
    const { refreshBefore } = await pipe.subscribeWebhook(params, { url, secret })
    return { expiresAt: refreshBefore ? new Date(refreshBefore) : null }
  }

  /** False when there is no such subscription. */
  async function unsubscribe(
    principal: string,
    target: SubscriptionTarget,
    authInfo: AuthInfo | undefined,
  ): Promise<boolean> {
    const url = await webhookUrlOf(principal, target)
    try {
      await createCallerPipe(authInfo).unsubscribeWebhook(target, url)
    } catch (error) {
      if (isNotFound(error)) return false
      throw error
    }
    reportEnd({ principal, ...target, reason: 'unsubscribed' })
    return true
  }

  return {
    subscribe,
    unsubscribe,
    createWebhookSender: (options: { passthrough?: WebhookSender | undefined } = {}) =>
      createWebhookSender({ router, ...options }),
  }
}

function isNotFound(error: unknown): boolean {
  return error instanceof ProtocolError && EventsError.fromProtocolError(error)?.kind === 'notFound'
}
