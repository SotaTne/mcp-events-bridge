import { ProtocolError } from '@modelcontextprotocol/client'
import { EventsError } from '@modelcontextprotocol/client/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import { createWebhookRouter } from '../../webhook/router'
import { deriveWebhookSecrets } from '../../webhook/secrets'
import { createWebhookSender } from '../../webhook/sender'
import { withVerifiedWebhook } from '../../webhook/with-verified-webhook'
import { createCallerPipe } from '../caller-pipe'
import type { EventDelivery } from '../event-delivery'
import { subscriptionKey } from '../subscription-key'
import type { Subscriber } from '../subscription-operations'
import type {
  CursorStore,
  OptionsForEveryMode,
  SubscribeParams,
  SubscriptionTarget,
  WebhookOperations,
} from '../types'
import { subscriptionOf, WEBHOOK_URL_HOSTS, webhookUrlOf } from './webhook-url'

interface WebhookSubscriberOptions extends Required<OptionsForEveryMode>, EventDelivery {
  masterSecret: string
  cursorStore: CursorStore | undefined
}

/**
 * Has the server send events to URLs that only reach this bridge. The server remembers the
 * subscriptions and nothing is kept here, so any process with the same master secret can go
 * on with them. How far each one got is for the client to remember, so that goes to the
 * `cursorStore`.
 */
export function createWebhookSubscriber({
  fetch,
  masterSecret,
  cursorStore,
  deliver,
  reportGap,
  reportEnd,
  onError,
}: WebhookSubscriberOptions): Subscriber & WebhookOperations {
  const pipeOptions = { fetch, onError }
  const secrets = deriveWebhookSecrets(masterSecret)
  const router = createWebhookRouter()
  router.attach(WEBHOOK_URL_HOSTS, receive)

  function receive(request: Request): Promise<Response> {
    return withVerifiedWebhook(request, secrets.forRequest(request), async (verified) => {
      const { principal, target } = subscriptionOf(request.url)
      const key = subscriptionKey(principal, target)
      if (verified.kind === 'event') {
        try {
          await deliver(principal, verified.event)
        } catch (error) {
          onError(error as Error)
          throw error // The server sends the event again.
        }
        await rememberCursor(key, verified.event.cursor)
      } else if (verified.kind === 'gap') {
        reportGap(target.name)
        await rememberCursor(key, verified.cursor)
      } else {
        await forgetCursor(key)
        reportEnd({ principal, ...target, reason: 'terminated', error: verified.error })
      }
    })
  }

  /** Never rejects: going on from an older cursor only makes some events come again. */
  async function rememberCursor(key: string, cursor: string | null | undefined): Promise<void> {
    if (cursor) await cursorStore?.put(key, cursor).catch(onError)
  }

  /** The next subscription starts from now, not from where this one ended. */
  async function forgetCursor(key: string): Promise<void> {
    await cursorStore?.delete(key).catch(onError)
  }

  async function subscribe(
    principal: string,
    params: SubscribeParams,
    authInfo: AuthInfo | undefined,
  ): Promise<{ expiresAt: Date | null }> {
    const url = await webhookUrlOf(principal, params)
    const secret = await secrets.forUrl(url)
    const pipe = createCallerPipe(pipeOptions, authInfo)
    const key = subscriptionKey(principal, params)
    const cursor = params.cursor === undefined ? await cursorStore?.get(key) : params.cursor
    const granted = await pipe.subscribeWebhook({ ...params, cursor }, { url, secret })
    // Without a cursor, the server may say so on every renewal, and tells us with a gap anyway.
    if (cursor && granted.truncated) reportGap(params.name)
    await rememberCursor(key, granted.cursor)
    const { refreshBefore } = granted
    return { expiresAt: refreshBefore ? new Date(refreshBefore) : null }
  }

  async function unsubscribe(
    principal: string,
    target: SubscriptionTarget,
    authInfo: AuthInfo | undefined,
  ): Promise<boolean> {
    const url = await webhookUrlOf(principal, target)
    let existed = true
    try {
      await createCallerPipe(pipeOptions, authInfo).unsubscribeWebhook(target, url)
    } catch (error) {
      if (!isNotFound(error)) throw error
      existed = false
    }
    // Even if it had already lapsed, as its cursor may still be there.
    await forgetCursor(subscriptionKey(principal, target))
    if (existed) reportEnd({ principal, ...target, reason: 'unsubscribed' })
    return existed
  }

  return {
    subscribe,
    unsubscribe,
    createWebhookSender: (options) => createWebhookSender({ router, ...options }),
  }
}

function isNotFound(error: unknown): boolean {
  return error instanceof ProtocolError && EventsError.fromProtocolError(error)?.kind === 'notFound'
}
