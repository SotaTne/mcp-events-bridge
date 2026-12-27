import type { PushStream } from '@mcp-events-polyfill/pipe'
import type { AuthInfo } from '@modelcontextprotocol/server'
import { createCallerPipe } from '../caller-pipe'
import type { EventDelivery } from '../event-delivery'
import { subscriptionKey } from '../subscription-key'
import type { Subscriber } from '../subscription-operations'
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
  /** All that renewing changes. The stream stays open, and uses these when it reconnects. */
  authInfo: AuthInfo | undefined
}

type EndCause = Pick<SubscriptionEnd, 'reason' | 'error'>

/** Holds push streams open in this process, one per principal, event type and arguments. */
export function createPushSubscriber({
  fetch,
  deliver,
  reportGap,
  reportEnd,
  onError,
}: Required<OptionsForEveryMode> & EventDelivery): Subscriber {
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
    const fetchUntilExpired = async (request: Request) => {
      if (isExpired(starting.authInfo)) {
        void endSubscription(key, { reason: 'expired' })
        throw credentialsExpired()
      }
      return fetch(request, starting.authInfo)
    }
    const pipe = createCallerPipe({ fetch: fetchUntilExpired, onError }, authInfo)
    const stream = await pipe.subscribePush({ ...params, onGap: () => reportGap(params.name) })
    return Object.assign(starting, { stream })
  }

  async function deliverEvents(subscription: Subscription): Promise<void> {
    const { key, principal, stream } = subscription
    try {
      for await (const event of stream) {
        if (isExpired(subscription.authInfo)) {
          return void endSubscription(key, { reason: 'expired' })
        }
        await deliver(principal, event).catch(onError)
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

  function unsubscribe(principal: string, target: SubscriptionTarget): Promise<boolean> {
    const key = subscriptionKey(principal, target)
    return inTurn(key, async () => {
      if (!subscriptions.has(key)) return false
      await endSubscription(key, { reason: 'unsubscribed' })
      return true
    })
  }

  return { subscribe, unsubscribe }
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

/** Runs what has the same key one after another, whether or not the one before succeeded. */
function createTurns() {
  const lastTurns = new Map<string, Promise<unknown>>()

  return async function inTurn<T>(key: string, run: () => Promise<T>): Promise<T> {
    const turn = (lastTurns.get(key) ?? Promise.resolve()).then(run)
    const settled = Promise.allSettled([turn])
    lastTurns.set(key, settled)
    try {
      return await turn
    } finally {
      if (lastTurns.get(key) === settled) lastTurns.delete(key)
    }
  }
}
