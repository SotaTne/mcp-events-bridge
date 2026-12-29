import type { EventPipe, PushStream } from '@mcp-events-polyfill/pipe'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { EventDelivery } from '../event-delivery'
import { subscriptionKey } from '../subscription-key'
import type { CurrentSubscription, Subscriber } from '../subscription-operations'
import { createTurns } from '../turns'
import type {
  OptionsForEveryMode,
  SubscribeParams,
  SubscriptionEnd,
  SubscriptionTarget,
} from '../types'

interface Subscription {
  readonly key: string
  readonly principal: string
  readonly target: SubscriptionTarget
  readonly stream: PushStream
  readonly createdAt: Date
  /** All that renewing changes. The stream stays open, and uses these when it reconnects. */
  authInfo: AuthInfo | undefined
}

type EndCause = Pick<SubscriptionEnd, 'reason' | 'error'>

interface PushSubscriberOptions
  extends Pick<Required<OptionsForEveryMode>, 'onError'>, EventDelivery {
  /** Speaks to the server as whoever `authInfoNow` says on each request. Sends none if it throws. */
  pipeOf: (authInfoNow: () => AuthInfo | undefined) => EventPipe
}

/** Holds push streams open in this process, one per principal, event type and arguments. */
export function createPushSubscriber({
  pipeOf,
  deliver,
  reportGap,
  reportEnd,
  onError,
}: PushSubscriberOptions): Subscriber {
  // A subscription is here from when its stream is open until it ends.
  const subscriptions = new Map<string, Subscription>()
  const inTurn = createTurns()

  async function endSubscription(key: string, cause: EndCause): Promise<void> {
    const subscription = subscriptions.get(key)
    if (!subscription) return
    subscriptions.delete(key)
    const { principal, target, stream } = subscription
    reportEnd({ principal, ...target, ...cause })
    await stream.cancel().catch(onError)
  }

  async function start(
    key: string,
    principal: string,
    params: SubscribeParams,
    authInfo: AuthInfo | undefined,
  ): Promise<Subscription> {
    const target = { name: params.name, arguments: params.arguments }
    const starting = { key, principal, target, authInfo }
    // Pipe reopens a dropped stream by itself, and would retry expired credentials forever.
    const pipe = pipeOf(() => {
      if (isExpired(starting.authInfo)) {
        void endSubscription(key, { reason: 'expired' })
        throw credentialsExpired()
      }
      return starting.authInfo
    })
    const stream = await pipe.subscribePush({
      ...params,
      onGap: () => reportGap({ principal, ...target }),
    })
    return Object.assign(starting, { stream, createdAt: new Date() })
  }

  async function deliverEvents(subscription: Subscription): Promise<void> {
    const { key, principal, target, stream } = subscription
    try {
      for await (const event of stream) {
        if (isExpired(subscription.authInfo)) {
          return void endSubscription(key, { reason: 'expired' })
        }
        await deliver(principal, target, event).catch(onError)
      }
    } catch (error) {
      void endSubscription(key, { reason: 'terminated', error: error as Error })
    }
  }

  function subscribe(
    principal: string,
    params: SubscribeParams,
    authInfo: AuthInfo | undefined,
  ): Promise<{ expiresAt: Date | null }> {
    const key = subscriptionKey(principal, params)
    return inTurn(key, async () => {
      const current = subscriptions.get(key)
      if (current) {
        renew(current, params, authInfo)
      } else {
        const subscription = await start(key, principal, params, authInfo)
        subscriptions.set(key, subscription)
        void deliverEvents(subscription)
      }
      return { expiresAt: expiryOf(authInfo) }
    })
  }

  async function subscriptionsOf(principal: string): Promise<CurrentSubscription[]> {
    return Array.from(subscriptions.values())
      .filter((it) => it.principal === principal && !isExpired(it.authInfo))
      .map(({ target, createdAt, authInfo }) => ({
        ...target,
        delivery: 'push',
        createdAt,
        expiresAt: expiryOf(authInfo),
      }))
  }

  function unsubscribe(principal: string, target: SubscriptionTarget): Promise<boolean> {
    const key = subscriptionKey(principal, target)
    return inTurn(key, async () => {
      if (!subscriptions.has(key)) return false
      await endSubscription(key, { reason: 'unsubscribed' })
      return true
    })
  }

  return { subscribe, subscriptionsOf, unsubscribe }
}

function renew(
  subscription: Subscription,
  { cursor, maxAgeMs }: SubscribeParams,
  authInfo: AuthInfo | undefined,
): void {
  if ((cursor ?? maxAgeMs ?? null) !== null) {
    throw new Error('Already subscribed. Unsubscribe first to set cursor or maxAgeMs')
  }
  if (isExpired(authInfo)) throw credentialsExpired()
  subscription.authInfo = authInfo
}

/** When the credentials end. `null` means never. */
function expiryOf(authInfo: AuthInfo | undefined): Date | null {
  return authInfo?.expiresAt === undefined ? null : new Date(authInfo.expiresAt * 1000)
}

function isExpired(authInfo: AuthInfo | undefined): boolean {
  const expiry = expiryOf(authInfo)
  return expiry !== null && expiry.getTime() <= Date.now()
}

const credentialsExpired = () => new Error('The credentials have expired')
