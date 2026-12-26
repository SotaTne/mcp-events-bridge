import { assertValidEventName, createMemoryStore } from '@mcp-events-bridge/core'
import type { EventOccurrence } from '@modelcontextprotocol/client/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import {
  createEventKeeperByPrincipal,
  type EventKeeperByPrincipal,
} from './event-keeper-by-principal'
import { createPushSubscriber } from './push/push-subscriber'
import type {
  BridgeMode,
  CommonOptions,
  ReadOperations,
  SubscribeOperations,
  SubscriptionEnd,
  SubscriptionOptions,
} from './types'

type PipeAndSubscriptionOptions = Required<Pick<CommonOptions<BridgeMode>, 'fetch' | 'onError'>> &
  Partial<SubscriptionOptions>

export function createSubscriptionOperations({
  fetch,
  onError,
  principalOf,
  store = createMemoryStore(),
  notify,
  onNotifyFail,
  onSubscriptionEnd,
}: PipeAndSubscriptionOptions): SubscribeOperations & ReadOperations {
  // The types already ask for these. This is for callers without them.
  if (!principalOf || !notify) {
    throw new TypeError('The push mode needs principalOf and notify')
  }

  const requirePrincipal = async (authInfo: AuthInfo | undefined): Promise<string> => {
    const principal = await principalOf(authInfo)
    if (!principal) throw new Error('This needs a caller the server can identify')
    return principal
  }
  const keeper = createEventKeeperByPrincipal(store)
  const subscriber = createPushSubscriber({
    fetch,
    onError,
    deliver: (principal, event) =>
      keepAndNotify(principal, event, { keeper, notify, onNotifyFail }),
    reportEnd: (end) => reportEnd(end, { onSubscriptionEnd, onError }),
  })

  return {
    async subscribe({ name, arguments: args, cursor, maxAgeMs }, authInfo) {
      // A name that cannot go into a reference would fail on every event instead.
      assertValidEventName(name)
      const { expiresAt } = await subscriber.subscribe(
        await requirePrincipal(authInfo),
        { name, arguments: args, cursor, maxAgeMs },
        authInfo,
      )
      return { name, refreshBefore: expiresAt?.toISOString() ?? null }
    },
    async unsubscribe({ name, arguments: args }, authInfo) {
      const principal = await requirePrincipal(authInfo)
      if (!(await subscriber.unsubscribe(principal, { name, arguments: args }))) {
        throw new Error(`Not subscribed to ${name} with these arguments`)
      }
    },
    read: async (id, authInfo) => keeper.read(await requirePrincipal(authInfo), id),
  }
}

/** Rejects when the event could not be kept, or when nobody takes the failure to notify. */
async function keepAndNotify(
  principal: string,
  { name, data, eventId, timestamp }: EventOccurrence,
  {
    keeper,
    notify,
    onNotifyFail,
  }: Pick<SubscriptionOptions, 'notify' | 'onNotifyFail'> & { keeper: EventKeeperByPrincipal },
): Promise<void> {
  const ref = await keeper.keep(principal, { name, data, eventId, timestamp })
  try {
    await notify(ref, { principal })
  } catch (error) {
    if (!onNotifyFail) throw error
    await onNotifyFail(error as Error, { principal, ref })
  }
}

/** Without `onSubscriptionEnd`, only an end with an error is worth reporting. */
function reportEnd(
  end: SubscriptionEnd,
  {
    onSubscriptionEnd,
    onError,
  }: Pick<SubscriptionOptions, 'onSubscriptionEnd'> & Pick<PipeAndSubscriptionOptions, 'onError'>,
): void {
  if (onSubscriptionEnd) {
    const tellApplication = async () => onSubscriptionEnd(end)
    tellApplication().catch(onError)
  } else if (end.error) onError(end.error)
}
