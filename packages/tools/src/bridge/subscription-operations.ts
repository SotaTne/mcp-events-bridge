import { assertValidEventName } from '@mcp-events-polyfill/core'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { EventKeeperByPrincipal } from './event-keeper-by-principal'
import type {
  ReadOperations,
  SubscribeOperations,
  SubscribeParams,
  SubscriptionOptions,
  SubscriptionsStatus,
  SubscriptionTarget,
} from './types'

/** A subscription that still gets events. */
export interface CurrentSubscription extends SubscriptionTarget {
  delivery: SubscriptionsStatus['subscriptions'][number]['delivery']
  createdAt: Date
  expiresAt: Date | null
}

/** Subscribes on the server in one way or another. Each mode that subscribes has its own. */
export interface Subscriber {
  /** Subscribes, or renews the same subscription. Answers when it ends, `null` for never. */
  subscribe(
    principal: string,
    params: SubscribeParams,
    authInfo: AuthInfo | undefined,
  ): Promise<{ expiresAt: Date | null }>
  /** The subscriptions that still get events. */
  subscriptionsOf(principal: string, authInfo: AuthInfo | undefined): Promise<CurrentSubscription[]>
  /** False when there is no such subscription. */
  unsubscribe(
    principal: string,
    target: SubscriptionTarget,
    authInfo: AuthInfo | undefined,
  ): Promise<boolean>
}

interface SubscriptionOperationsParts extends Pick<SubscriptionOptions, 'principalOf'> {
  keeper: EventKeeperByPrincipal
  subscriber: Subscriber
}

/** Answers what callers ask for, once it is known who they are. */
export function createSubscriptionOperations({
  principalOf,
  keeper,
  subscriber,
}: SubscriptionOperationsParts): SubscribeOperations & ReadOperations {
  const requirePrincipal = async (authInfo: AuthInfo | undefined): Promise<string> => {
    const principal = await principalOf(authInfo)
    if (!principal) throw new Error('This needs a caller the server can identify')
    return principal
  }

  return {
    async subscribe({ name, arguments: args, cursor, maxAgeMs }, authInfo) {
      // A name that cannot go into a reference would fail on every event instead.
      assertValidEventName(name)
      const { expiresAt } = await subscriber.subscribe(
        await requirePrincipal(authInfo),
        { name, arguments: args, cursor, maxAgeMs },
        authInfo,
      )
      return { name, refreshBefore: refreshBeforeOf(expiresAt) }
    },
    async status(authInfo) {
      const principal = await requirePrincipal(authInfo)
      const subscriptions = await subscriber.subscriptionsOf(principal, authInfo)
      return {
        now: new Date().toISOString(),
        subscriptions: subscriptions.map(({ name, arguments: args = {}, ...rest }) => ({
          name,
          arguments: args,
          delivery: rest.delivery,
          createdAt: rest.createdAt.toISOString(),
          refreshBefore: refreshBeforeOf(rest.expiresAt),
        })),
      }
    },
    async unsubscribe({ name, arguments: args }, authInfo) {
      const principal = await requirePrincipal(authInfo)
      if (!(await subscriber.unsubscribe(principal, { name, arguments: args }, authInfo))) {
        throw new Error(`Not subscribed to ${name} with these arguments`)
      }
    },
    read: async (id, authInfo) => keeper.read(await requirePrincipal(authInfo), id),
  }
}

const refreshBeforeOf = (expiresAt: Date | null) => expiresAt?.toISOString() ?? null
