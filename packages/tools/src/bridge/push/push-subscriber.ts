import type { EventPipe, PushStream } from '@mcp-events-polyfill/pipe'
import type { AuthInfo } from '@modelcontextprotocol/server'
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
  SubscriptionEnd,
  SubscriptionTarget,
} from '../types'

interface Subscription {
  readonly key: string
  readonly recipient: Recipient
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
  cursorStore: CursorStore | undefined
}

/**
 * Holds push streams open in this process, one per recipient, event type and arguments. How far
 * each one got goes to the `cursorStore`, so that the next process can go on from there.
 */
export function createPushSubscriber({
  pipeOf,
  cursorStore,
  deliver,
  reportGap,
  reportEnd,
  onError,
}: PushSubscriberOptions): Subscriber {
  // A subscription is here from when its stream is open until it ends.
  const subscriptions = new Map<string, Subscription>()
  const cursors = createSubscriptionCursors({ cursorStore, onError })
  const inTurn = createTurns()

  async function endSubscription(key: string, cause: EndCause): Promise<void> {
    const subscription = subscriptions.get(key)
    if (!subscription) return
    subscriptions.delete(key)
    const { recipient, target, stream } = subscription
    const closing = stream.cancel().catch(onError)
    // Someone whose credentials expired can sign in again and go on. Forgotten before the report,
    // so that the application can subscribe from there.
    if (cause.reason !== 'expired') await cursors.forget(key)
    void reportEnd({ ...recipient, ...target, ...cause })
    await closing
  }

  async function start(
    key: string,
    recipient: Recipient,
    params: SubscribeParams,
    authInfo: AuthInfo | undefined,
  ): Promise<Subscription> {
    const target = { name: params.name, arguments: params.arguments }
    const starting = { key, recipient, target, authInfo }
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
      cursor: await cursors.startOf(key, params),
      onGap: () => void reportGap({ ...recipient, ...target }),
    })
    return Object.assign(starting, { stream, createdAt: new Date() })
  }

  async function deliverEvents(subscription: Subscription): Promise<void> {
    const { key, recipient, target, stream } = subscription
    try {
      for await (const event of stream) {
        if (isExpired(subscription.authInfo)) {
          return void endSubscription(key, { reason: 'expired' })
        }
        try {
          await deliver(recipient, target, event)
        } catch (error) {
          onError(error as Error)
          continue
        }
        // Unless it ended meanwhile, as its cursor is forgotten then.
        if (subscriptions.get(key) === subscription) await cursors.remember(key, event.cursor)
      }
    } catch (error) {
      void endSubscription(key, { reason: 'terminated', error: error as Error })
    }
  }

  function subscribe(
    recipient: Recipient,
    params: SubscribeParams,
    authInfo: AuthInfo | undefined,
  ): Promise<{ expiresAt: Date | null }> {
    const key = subscriptionKey(recipient, params)
    return inTurn(key, async () => {
      const current = subscriptions.get(key)
      if (current) {
        renew(current, params, authInfo)
        // Once more, as the store may let an entry go when no event comes for long.
        await cursors.remember(key, current.stream.cursor)
      } else {
        const subscription = await start(key, recipient, params, authInfo)
        subscriptions.set(key, subscription)
        await cursors.remember(key, subscription.stream.cursor)
        void deliverEvents(subscription)
      }
      return { expiresAt: expiryOf(authInfo) }
    })
  }

  async function subscriptionsOf(recipient: Recipient): Promise<CurrentSubscription[]> {
    return Array.from(subscriptions.values())
      .filter((it) => isSameRecipient(it.recipient, recipient) && !isExpired(it.authInfo))
      .map(({ target, createdAt, authInfo }) => ({
        ...target,
        delivery: 'push',
        createdAt,
        expiresAt: expiryOf(authInfo),
      }))
  }

  function unsubscribe(recipient: Recipient, target: SubscriptionTarget): Promise<boolean> {
    const key = subscriptionKey(recipient, target)
    return inTurn(key, async () => {
      if (!subscriptions.has(key)) {
        // One of a process that stopped may have left its cursor.
        await cursors.forget(key)
        return false
      }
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

function isSameRecipient(one: Recipient, other: Recipient): boolean {
  return one.principal === other.principal && one.destination === other.destination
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
