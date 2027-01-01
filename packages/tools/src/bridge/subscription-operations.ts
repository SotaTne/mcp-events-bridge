import { assertValidEventName } from '@mcp-events-polyfill/core'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { EventInboxByPrincipal } from './event-inbox-by-principal'
import type {
  CallerRequest,
  ReadOperations,
  Recipient,
  SubscribeOperations,
  SubscribeParams,
  SubscriptionOptions,
  SubscriptionsStatus,
  SubscriptionTarget,
} from './types'

/** A subscription that still gets events. */
export interface CurrentSubscription extends SubscriptionTarget, Pick<Recipient, 'destination'> {
  delivery: SubscriptionsStatus['subscriptions'][number]['delivery']
  createdAt: Date
  expiresAt: Date | null
}

/** Subscribes on the server in one way or another. Each mode that subscribes has its own. */
export interface Subscriber {
  /** Subscribes, or renews the same subscription. Answers when it ends, `null` for never. */
  subscribe(
    recipient: Recipient,
    params: SubscribeParams,
    authInfo: AuthInfo | undefined,
  ): Promise<{ expiresAt: Date | null }>
  /** The principal's subscriptions that still get events, whatever their destination. */
  subscriptionsOf(principal: string, authInfo: AuthInfo | undefined): Promise<CurrentSubscription[]>
  /** False when there is no such subscription. */
  unsubscribe(
    recipient: Recipient,
    target: SubscriptionTarget,
    authInfo: AuthInfo | undefined,
  ): Promise<boolean>
}

interface SubscriptionOperationsParts extends Pick<
  SubscriptionOptions,
  'principalOf' | 'destinationOf' | 'createConnector'
> {
  inbox: EventInboxByPrincipal
  subscriber: Subscriber
}

/** Answers what callers ask for, once it is known who they are. */
export function createSubscriptionOperations({
  principalOf,
  destinationOf,
  createConnector,
  inbox,
  subscriber,
}: SubscriptionOperationsParts): SubscribeOperations & ReadOperations {
  const requirePrincipal = async (authInfo: AuthInfo | undefined): Promise<string> => {
    const principal = await principalOf(authInfo)
    // Anything but proper text could be the same as another user's in a key or a URL.
    if (!principal || typeof principal !== 'string' || !principal.isWellFormed()) {
      throw new Error('This needs a caller the server can identify')
    }
    return principal
  }

  const requireRecipient = async (
    authInfo: AuthInfo | undefined,
    _meta: CallerRequest['_meta'],
  ): Promise<Recipient> => {
    const principal = await requirePrincipal(authInfo)
    const destination = await destinationOf({ principal, authInfo, _meta })
    return { principal, destination }
  }

  return {
    async subscribe({ name, arguments: args, cursor, maxAgeMs }, authInfo, _meta) {
      // A name that cannot go into a reference would fail on every event instead.
      assertValidEventName(name)
      const recipient = await requireRecipient(authInfo, _meta)
      // Only to hear now, while the agent is listening, if messages could not reach them.
      await createConnector(recipient)
      const { expiresAt } = await subscriber.subscribe(
        recipient,
        { name, arguments: args, cursor, maxAgeMs },
        authInfo,
      )
      return { name, refreshBefore: refreshBeforeOf(expiresAt) }
    },
    async status(authInfo, _meta) {
      const recipient = await requireRecipient(authInfo, _meta)
      const subscriptions = await subscriber.subscriptionsOf(recipient.principal, authInfo)
      return {
        now: new Date().toISOString(),
        destination: recipient.destination ?? null,
        subscriptions: subscriptions.map(({ name, arguments: args = {}, ...rest }) => ({
          name,
          arguments: args,
          destination: rest.destination ?? null,
          delivery: rest.delivery,
          createdAt: rest.createdAt.toISOString(),
          refreshBefore: refreshBeforeOf(rest.expiresAt),
        })),
      }
    },
    async unsubscribe({ name, arguments: args, destination }, authInfo, _meta) {
      const recipient =
        destination === undefined
          ? await requireRecipient(authInfo, _meta)
          : {
              principal: await requirePrincipal(authInfo),
              ...(destination !== null && { destination }),
            }
      if (!(await subscriber.unsubscribe(recipient, { name, arguments: args }, authInfo))) {
        throw new Error(`Not subscribed to ${name} with these arguments`)
      }
    },
    read: async (id, authInfo) => inbox.read(await requirePrincipal(authInfo), id),
  }
}

const refreshBeforeOf = (expiresAt: Date | null) => expiresAt?.toISOString() ?? null
