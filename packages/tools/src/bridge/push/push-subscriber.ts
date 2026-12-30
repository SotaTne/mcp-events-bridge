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
  readonly createdAt: Date
  /** All that renewing changes. The stream stays open, and uses these when it reconnects. */
  authInfo: AuthInfo | undefined
  stream: PushStream
  /** Replaces the stream with one that goes on from the same position. */
  reopen: () => Promise<void>
  /** Aborted when the subscription ends. */
  readonly ended: AbortController
}

/**
 * The waits before asking the server for an event again. They are what the SDK's server waits by
 * default before it sends a webhook again.
 */
const retryDelaysMs = [5_000, 30_000, 120_000, 300_000]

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

  /** Does nothing when it is no longer, or not yet, the one with its key. */
  async function endSubscription(ending: { readonly key: string }, cause: EndCause): Promise<void> {
    const { key } = ending
    const subscription = subscriptions.get(key)
    if (!subscription || subscription !== ending) return
    subscriptions.delete(key)
    const { recipient, target, stream, ended } = subscription
    ended.abort()
    const closing = stream.cancel().catch(onError)
    // Not when the credentials expired, as one can sign in again and go on. Before the report, so
    // that the application can subscribe from there.
    if (cause.reason === 'terminated') await cursors.forget(key)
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
    const createdAt = new Date()
    const starting = { key, recipient, target, createdAt, authInfo, ended: new AbortController() }
    // Pipe reopens a dropped stream by itself, and would retry expired credentials forever.
    const pipe = pipeOf(() => {
      if (isExpired(starting.authInfo)) {
        void endSubscription(starting, { reason: 'expired' })
        throw credentialsExpired()
      }
      return starting.authInfo
    })
    const onGap = () => void reportGap({ ...recipient, ...target })
    const cursor = await cursors.startOf(key, params)
    const stream = await pipe.subscribePush({ ...params, cursor, onGap })
    const subscription: Subscription = Object.assign(starting, {
      stream,
      async reopen() {
        const { maxAgeMs } = params
        const reopened = await pipe.subscribePush({
          ...target,
          cursor: subscription.stream.cursor,
          // Counts from when the request is made, but the caller meant when they subscribed.
          ...(maxAgeMs !== undefined && { maxAgeMs: maxAgeMs + Date.now() - createdAt.getTime() }),
          onGap,
        })
        if (subscription.ended.signal.aborted) await reopened.cancel().catch(onError)
        else subscription.stream = reopened
      },
    })
    return subscription
  }

  /**
   * Hands over the events one by one. The position says that all before it were kept, so it stays
   * before one that could not be, and the server sends that one again on a new stream.
   */
  async function deliverEvents(subscription: Subscription): Promise<void> {
    const { recipient, target, ended } = subscription
    let failed: { eventId: string; times: number } | undefined

    /** Whether it stopped at an event to ask for again. */
    async function deliverUntilFailure(): Promise<boolean> {
      for await (const event of subscription.stream) {
        if (isExpired(subscription.authInfo)) {
          void endSubscription(subscription, { reason: 'expired' })
          return false
        }
        try {
          await deliver(recipient, target, event)
        } catch (error) {
          onError(error as Error)
          if (ended.signal.aborted) return false
          const { eventId } = event
          failed = { eventId, times: failed?.eventId === eventId ? failed.times + 1 : 1 }
          // Without a position, the server cannot send it again.
          if (subscription.stream.cursor !== null && failed.times <= retryDelaysMs.length)
            return true
          void reportGap({ ...recipient, ...target })
          continue
        }
        // Unless it ended meanwhile, as its cursor is forgotten then.
        if (!ended.signal.aborted) await cursors.remember(subscription.key, event.cursor)
      }
      return false
    }

    try {
      while (await deliverUntilFailure()) {
        await waitUnlessAborted(retryDelaysMs[failed!.times - 1]!, ended.signal)
        if (ended.signal.aborted) return
        await subscription.reopen()
      }
    } catch (error) {
      void endSubscription(subscription, { reason: 'terminated', error: error as Error })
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

  async function subscriptionsOf(principal: string): Promise<CurrentSubscription[]> {
    return Array.from(subscriptions.values())
      .filter((it) => it.recipient.principal === principal && !isExpired(it.authInfo))
      .map(({ recipient, target, createdAt, authInfo }) => ({
        ...target,
        destination: recipient.destination,
        delivery: 'push',
        createdAt,
        expiresAt: expiryOf(authInfo),
      }))
  }

  function unsubscribe(recipient: Recipient, target: SubscriptionTarget): Promise<boolean> {
    const key = subscriptionKey(recipient, target)
    return inTurn(key, async () => {
      const subscription = subscriptions.get(key)
      if (subscription) await endSubscription(subscription, { reason: 'unsubscribed' })
      // Even if it went with its process, as its cursor may still be there.
      await cursors.forget(key)
      return subscription !== undefined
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

/** Resolves after the wait, or at once when aborted. */
function waitUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    function finish() {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    // oxlint-disable-next-line no-restricted-globals -- push already needs a process that stays, for its stream.
    const timer = setTimeout(finish, ms)
    signal.addEventListener('abort', finish)
  })
}
