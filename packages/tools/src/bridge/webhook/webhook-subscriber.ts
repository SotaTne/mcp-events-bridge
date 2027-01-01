import type { EventPipe } from '@mcp-events-polyfill/pipe'
import { ProtocolError } from '@modelcontextprotocol/client'
import { EventsError } from '@modelcontextprotocol/client/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { WebhookSubscriptionStore } from '@modelcontextprotocol/server/ext/events'
import { createWebhookRouter } from '../../webhook/router'
import { deriveWebhookSecrets } from '../../webhook/secrets'
import { createWebhookSender } from '../../webhook/sender'
import { withVerifiedWebhook } from '../../webhook/with-verified-webhook'
import type { EventDelivery } from '../event-delivery'
import { createSubscriptionCursors } from '../subscription-cursors'
import { subscriptionKey } from '../subscription-key'
import type { CurrentSubscription, Subscriber } from '../subscription-operations'
import { createTurns } from '../turns'
import type {
  CursorStore,
  OptionsForEveryMode,
  Recipient,
  SubscribeParams,
  SubscriptionTarget,
  WebhookOperations,
  WebhookSubscriptionStoreByPrincipal,
} from '../types'
import { isWebhookUrl, subscriptionOf, WEBHOOK_URL_HOSTS, webhookUrlOf } from './webhook-url'

interface WebhookSubscriberOptions
  extends Pick<Required<OptionsForEveryMode>, 'onError'>, EventDelivery {
  /** Speaks to the server as this caller. */
  pipeOf: (authInfo: AuthInfo | undefined) => EventPipe
  masterSecret: string
  webhookStore: WebhookSubscriptionStore | WebhookSubscriptionStoreByPrincipal
  cursorStore: CursorStore | undefined
}

/**
 * Has the server send events to URLs that only reach this bridge. The server remembers the
 * subscriptions and nothing is kept here, so any process with the same master secret can go
 * on with them. How far each one got is for the client to remember, so that goes to the
 * `cursorStore`.
 */
export function createWebhookSubscriber({
  pipeOf,
  masterSecret,
  webhookStore,
  cursorStore,
  deliver,
  reportGap,
  reportEnd,
  onError,
}: WebhookSubscriberOptions): Subscriber & WebhookOperations {
  const secrets = deriveWebhookSecrets(masterSecret)
  const router = createWebhookRouter()
  const cursors = createSubscriptionCursors({ cursorStore, onError })
  const inTurn = createTurns()
  router.attach(WEBHOOK_URL_HOSTS, receive)

  function receive(request: Request): Promise<Response> {
    return withVerifiedWebhook(request, secrets.forRequest(request), async (verified) => {
      const { recipient, target } = subscriptionOf(request.url)
      const key = subscriptionKey(recipient, target)
      if (verified.kind === 'event') {
        try {
          await deliver(recipient, target, verified.event)
        } catch (error) {
          onError(error as Error)
          throw error // The server sends the event again.
        }
        await cursors.remember(key, verified.event.cursor)
      } else if (verified.kind === 'gap') {
        await reportGap({ ...recipient, ...target })
        await cursors.remember(key, verified.cursor)
      } else {
        await cursors.forget(key)
        await reportEnd({ ...recipient, ...target, reason: 'terminated', error: verified.error })
      }
    })
  }

  async function subscribe(
    recipient: Recipient,
    params: SubscribeParams,
    authInfo: AuthInfo | undefined,
  ): Promise<{ expiresAt: Date | null; hasGap: boolean }> {
    const url = await webhookUrlOf(recipient, params, masterSecret)
    const secret = await secrets.forUrl(url)
    const key = subscriptionKey(recipient, params)
    const cursor = await cursors.startOf(key, params)
    const granted = await pipeOf(authInfo).subscribeWebhook({ ...params, cursor }, { url, secret })
    await cursors.remember(key, granted.cursor)
    const { refreshBefore } = granted
    return {
      expiresAt: refreshBefore ? new Date(refreshBefore) : null,
      // Without a cursor, the server may say so on every renewal, and tells us with a gap anyway.
      hasGap: Boolean(cursor && granted.truncated),
    }
  }

  async function subscriptionsOf(
    principal: string,
    authInfo: AuthInfo | undefined,
  ): Promise<CurrentSubscription[]> {
    const current: CurrentSubscription[] = []
    for await (const record of recordsFor(principal, authInfo)) {
      if (record.principal !== principal || record.expiresAt <= Date.now()) continue
      if (!(await isWebhookUrl(record.url, masterSecret))) continue
      current.push({
        name: record.name,
        arguments: record.arguments,
        destination: subscriptionOf(record.url).recipient.destination,
        delivery: 'webhook',
        createdAt: new Date(record.createdAt),
        expiresAt: new Date(record.expiresAt),
      })
    }
    return current
  }

  /** Has all of the principal's. Unless the store can tell them apart, everyone else's too. */
  async function* recordsFor(principal: string, authInfo: AuthInfo | undefined) {
    if ('listWebhookSubscriptionsByPrincipal' in webhookStore) {
      yield* webhookStore.listWebhookSubscriptionsByPrincipal(principal)
      return
    }
    const { events } = await pipeOf(authInfo).list({})
    for (const { name } of events) yield* webhookStore.listByName(name)
  }

  async function unsubscribe(
    recipient: Recipient,
    target: SubscriptionTarget,
    authInfo: AuthInfo | undefined,
  ): Promise<boolean> {
    const url = await webhookUrlOf(recipient, target, masterSecret)
    let existed = true
    try {
      await pipeOf(authInfo).unsubscribeWebhook(target, url)
    } catch (error) {
      if (!isNotFound(error)) throw error
      existed = false
    }
    // Even if it had already lapsed, as its cursor may still be there.
    await cursors.forget(subscriptionKey(recipient, target))
    if (existed) void reportEnd({ ...recipient, ...target, reason: 'unsubscribed' })
    return existed
  }

  return {
    // One at a time for each principal. The server verifies the URL of a new subscription, and
    // refuses more than 3 such at once.
    async subscribe(recipient, params, authInfo) {
      const { expiresAt, hasGap } = await inTurn(recipient.principal, () =>
        subscribe(recipient, params, authInfo),
      )
      // After the turn, so that the application can subscribe from there.
      if (hasGap) {
        await reportGap({ ...recipient, name: params.name, arguments: params.arguments })
      }
      return { expiresAt }
    },
    subscriptionsOf,
    unsubscribe: (recipient, ...rest) =>
      inTurn(recipient.principal, () => unsubscribe(recipient, ...rest)),
    createWebhookSender: (options) => createWebhookSender({ router, ...options }),
  }
}

function isNotFound(error: unknown): boolean {
  return error instanceof ProtocolError && EventsError.fromProtocolError(error)?.kind === 'notFound'
}
