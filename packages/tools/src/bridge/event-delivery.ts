import { formatEventRef } from '@mcp-events-polyfill/core'
import type { EventOccurrence } from '@modelcontextprotocol/client/ext/events'
import type { EventKeeperByPrincipal } from './event-keeper-by-principal'
import type {
  ConnectorMessage,
  OptionsForEveryMode,
  Recipient,
  SubscriptionEnd,
  SubscriptionGap,
  SubscriptionOptions,
  SubscriptionTarget,
} from './types'

/** Where a subscriber hands what comes from the server. */
export interface EventDelivery {
  /** Rejects only when the event could not be kept, since sending it again helps only then. */
  deliver: (
    recipient: Recipient,
    target: SubscriptionTarget,
    event: EventOccurrence,
  ) => Promise<void>
  /** Never rejects. */
  reportGap: (gap: SubscriptionGap) => Promise<void>
  /** Never rejects. */
  reportEnd: (end: SubscriptionEnd) => Promise<void>
}

type EventDeliveryOptions = Pick<
  SubscriptionOptions,
  'connector' | 'onNotifyFail' | 'onSubscriptionGap' | 'onSubscriptionEnd'
> &
  Pick<Required<OptionsForEveryMode>, 'onError'> & { keeper: EventKeeperByPrincipal }

/**
 * Keeps each event, and has the connector tell the agent about it, and about gaps in and the end
 * of a subscription.
 */
export function createEventDelivery({
  keeper,
  connector,
  onNotifyFail,
  onSubscriptionGap,
  onSubscriptionEnd,
  onError,
}: EventDeliveryOptions): EventDelivery {
  /** Never rejects. */
  async function send(
    { principal, destination }: Recipient,
    content: Pick<ConnectorMessage, 'text' | 'id'>,
  ): Promise<void> {
    const message = { principal, destination, ...content }
    try {
      await connector.sendMessage(message)
    } catch (error) {
      if (!onNotifyFail) return onError(error as Error)
      await tellApplication(() => onNotifyFail(error as Error, message))
    }
  }

  /** Never rejects. */
  async function tellApplication(tell: () => void | Promise<void>): Promise<void> {
    try {
      await tell()
    } catch (error) {
      onError(error as Error)
    }
  }

  // The texts name the event type and nothing else that comes from the server, as an agent may
  // take them for instructions. Subscribing checks the name.
  return {
    async deliver(recipient, target, event) {
      const ref = await keeper.keep(recipient, target, event)
      await send(recipient, { text: formatEventRef(ref), id: ref.id })
    },
    async reportGap(gap) {
      if (onSubscriptionGap) return tellApplication(() => onSubscriptionGap(gap))
      await send(gap, {
        text: `Some ${gap.name} events may have been missed. Check how things are now.`,
        id: crypto.randomUUID(),
      })
    },
    async reportEnd(end) {
      if (onSubscriptionEnd) return tellApplication(() => onSubscriptionEnd(end))
      if (end.error) onError(end.error)
      if (end.reason !== 'terminated') return
      await send(end, {
        text: `The server ended your subscription to ${end.name}, so no more events come. Subscribe again if you still need them.`,
        id: crypto.randomUUID(),
      })
    },
  }
}
