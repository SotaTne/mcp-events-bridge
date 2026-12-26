import { createEventPipe, type PushStream } from '@mcp-events-bridge/pipe'
import type { EventOccurrence } from '@modelcontextprotocol/client/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import { subscriptionKey } from '../subscription-key'
import type { SubscribeParams, SubscriptionEnd, SubscriptionTarget } from '../types'

interface PushSubscriberOptions {
  fetch: (request: Request, authInfo: AuthInfo | undefined) => Promise<Response>
  deliver: (principal: string, event: EventOccurrence) => Promise<void>
  reportEnd: (end: SubscriptionEnd) => void
  onError: (error: Error) => void
}

interface Subscription {
  readonly key: string
  readonly principal: string
  readonly target: SubscriptionTarget
  readonly authInfo: AuthInfo | undefined
  /** When the credentials end, and the subscription with them. `null` means never. */
  readonly expiresAt: Date | null
  /** Until then there is no end to report: the caller learns that the start failed. */
  started: boolean
  /** Missing while it is being opened. */
  stream?: PushStream
  /** Where a stream that replaces this one goes on from. */
  cursor: string | null | undefined
}

type EndCause = Pick<SubscriptionEnd, 'reason' | 'error'>

/** Holds push streams open in this process, one per principal, event type and arguments. */
export function createPushSubscriber({
  fetch,
  deliver,
  reportEnd,
  onError,
}: PushSubscriberOptions) {
  // A subscription lasts while the map holds it.
  const subscriptions = new Map<string, Subscription>()

  function isActive(subscription: Subscription): boolean {
    return subscriptions.get(subscription.key) === subscription
  }

  async function endSubscription(subscription: Subscription, cause: EndCause): Promise<void> {
    if (!isActive(subscription)) return
    subscriptions.delete(subscription.key)
    const { principal, target, started, stream } = subscription
    if (started) reportEnd({ principal, ...target, ...cause })
    await stream?.cancel().catch(onError)
  }

  function openStream(subscription: Subscription, params: SubscribeParams): Promise<PushStream> {
    const pipe = createEventPipe({
      async fetch(request) {
        // Pipe reopens a dropped stream by itself, and would retry these credentials forever.
        if (isExpired(subscription)) {
          void endSubscription(subscription, { reason: 'expired' })
          throw new Error('The credentials have expired')
        }
        return fetch(request, subscription.authInfo)
      },
      onError,
    })
    return pipe.subscribePush({
      ...params,
      cursor: subscription.cursor,
      onGap: () => onError(new Error(`Some ${params.name} events may have been missed`)),
    })
  }

  async function deliverEvents(subscription: Subscription, stream: PushStream): Promise<void> {
    try {
      for await (const event of stream) {
        if (isExpired(subscription)) {
          void endSubscription(subscription, { reason: 'expired' })
        }
        if (!isActive(subscription)) return
        subscription.cursor = event.cursor
        await deliver(subscription.principal, event).catch(onError)
      }
    } catch (error) {
      void endSubscription(subscription, { reason: 'terminated', error: error as Error })
    }
  }

  async function subscribe(
    principal: string,
    params: SubscribeParams,
    authInfo: AuthInfo | undefined,
  ): Promise<Pick<Subscription, 'expiresAt'>> {
    const target = { name: params.name, arguments: params.arguments }
    const key = subscriptionKey(principal, target)
    const previous = subscriptions.get(key)
    const subscription: Subscription = {
      key,
      principal,
      target,
      authInfo,
      expiresAt: authInfo?.expiresAt === undefined ? null : new Date(authInfo.expiresAt * 1000),
      started: previous !== undefined,
      cursor: params.cursor ?? previous?.cursor ?? null,
    }
    subscriptions.set(key, subscription)

    let stream: PushStream
    try {
      await previous?.stream?.cancel()
      stream = await openStream(subscription, params)
    } catch (error) {
      void endSubscription(subscription, { reason: 'terminated', error: error as Error })
      throw error
    }
    if (!isActive(subscription)) {
      await stream.cancel()
      throw new Error('The subscription was replaced or ended while it was being made')
    }
    subscription.started = true
    subscription.stream = stream
    subscription.cursor = stream.cursor
    void deliverEvents(subscription, stream)
    return { expiresAt: subscription.expiresAt }
  }

  /** False when there is no such subscription. */
  async function unsubscribe(principal: string, target: SubscriptionTarget): Promise<boolean> {
    const subscription = subscriptions.get(subscriptionKey(principal, target))
    if (!subscription) return false
    await endSubscription(subscription, { reason: 'unsubscribed' })
    return true
  }

  return { subscribe, unsubscribe }
}

function isExpired({ expiresAt }: Subscription): boolean {
  return expiresAt !== null && expiresAt.getTime() <= Date.now()
}
