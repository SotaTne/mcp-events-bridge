import type { PushStream } from '@mcp-events-bridge/pipe'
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

/** Lasts until it ends, however often its connection is replaced. */
interface Subscription {
  readonly principal: string
  readonly target: SubscriptionTarget
  /** Where a connection that replaces this one goes on from. */
  cursor: string | null
  connection: PushConnection
}

/** What renewing replaces. */
interface PushConnection {
  readonly stream: PushStream
  /** When the credentials it was opened with end. `null` means never. */
  readonly expiresAt: Date | null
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
  // A subscription is here from when its first connection is open until it ends.
  const subscriptions = new Map<string, Subscription>()
  const inTurn = createTurns()

  /** Call it in the subscription's turn. */
  async function endSubscription(key: string, cause: EndCause): Promise<void> {
    const { principal, target, connection } = subscriptions.get(key)!
    subscriptions.delete(key)
    reportEnd({ principal, ...target, ...cause })
    await connection.stream.cancel().catch(onError)
  }

  /** Does nothing when the connection has been replaced: the subscription goes on without it. */
  function endWithConnection(key: string, connection: PushConnection, cause: EndCause) {
    return inTurn(key, async () => {
      if (subscriptions.get(key)?.connection === connection) await endSubscription(key, cause)
    })
  }

  async function openConnection(
    key: string,
    params: SubscribeParams,
    authInfo: AuthInfo | undefined,
  ): Promise<PushConnection> {
    const expiresAt = authInfo?.expiresAt === undefined ? null : new Date(authInfo.expiresAt * 1000)
    let connection: PushConnection | undefined
    // Pipe reopens a dropped stream by itself, and would retry expired credentials forever.
    const fetchUntilExpired: typeof fetch = async (request, caller) => {
      if (isPast(expiresAt)) {
        if (connection) void endWithConnection(key, connection, { reason: 'expired' })
        throw new Error('The credentials have expired')
      }
      return fetch(request, caller)
    }
    const pipe = createCallerPipe({ fetch: fetchUntilExpired, onError }, authInfo)
    const stream = await pipe.subscribePush({ ...params, onGap: () => reportGap(params.name) })
    connection = { stream, expiresAt }
    return connection
  }

  async function deliverEvents(key: string, connection: PushConnection): Promise<void> {
    /** The subscription that should get the event, if this is still its connection. */
    async function receiverOf(cursor: string | null): Promise<Subscription | undefined> {
      const subscription = subscriptions.get(key)
      if (subscription?.connection !== connection) return undefined
      if (isPast(connection.expiresAt)) {
        await endSubscription(key, { reason: 'expired' })
        return undefined
      }
      subscription.cursor = cursor
      return subscription
    }

    try {
      for await (const event of connection.stream) {
        // While the subscription is renewed, the event waits. The new connection brings it too.
        const receiver = await inTurn(key, () => receiverOf(event.cursor ?? null))
        if (!receiver) return
        await deliver(receiver.principal, event).catch(onError)
      }
    } catch (error) {
      await endWithConnection(key, connection, { reason: 'terminated', error: error as Error })
    }
  }

  function subscribe(
    principal: string,
    params: SubscribeParams,
    authInfo: AuthInfo | undefined,
  ): Promise<{ expiresAt: Date | null }> {
    const target = { name: params.name, arguments: params.arguments }
    const key = subscriptionKey(principal, target)
    return inTurn(key, async () => {
      const current = subscriptions.get(key)
      const cursor = params.cursor ?? current?.cursor ?? null
      const connection = await openConnection(key, { ...params, cursor }, authInfo)
      const replaced = current?.connection
      const { cursor: startedFrom } = connection.stream
      if (current) {
        current.connection = connection
        current.cursor = startedFrom
      } else {
        subscriptions.set(key, { principal, target, connection, cursor: startedFrom })
      }
      void deliverEvents(key, connection)
      await replaced?.stream.cancel().catch(onError)
      return { expiresAt: connection.expiresAt }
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

function isPast(time: Date | null): boolean {
  return time !== null && time.getTime() <= Date.now()
}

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
