import { formatEventRef } from '@mcp-events-polyfill/core'
import type { EventOccurrence } from '@modelcontextprotocol/client/ext/events'
import type { EventKeeperByPrincipal } from './event-keeper-by-principal'
import { subscriptionKey } from './subscription-key'
import { createTurns } from './turns'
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
  'createConnector' | 'onNotifyFail' | 'onSubscriptionGap' | 'onSubscriptionEnd'
> &
  Pick<Required<OptionsForEveryMode>, 'onError'> & { keeper: EventKeeperByPrincipal }

/**
 * Keeps each event, and has a connector tell the agent about it once, and about gaps in and the end of
 * a subscription.
 */
export function createEventDelivery({
  keeper,
  createConnector,
  onNotifyFail,
  onSubscriptionGap,
  onSubscriptionEnd,
  onError,
}: EventDeliveryOptions): EventDelivery {
  const inTurn = createTurns()

  /** Whether a connector sent it. Never rejects. */
  async function send(
    { principal, destination }: Recipient,
    message: ConnectorMessage,
  ): Promise<boolean> {
    const recipient = { principal, destination }
    try {
      const connector = await createConnector(recipient)
      await connector.sendMessage(message)
      return true
    } catch (error) {
      if (onNotifyFail) {
        await tellApplication(() => onNotifyFail(error as Error, { ...recipient, ...message }))
      } else onError(error as Error)
      return false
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
      // In turn, or the same event sent twice at once would find neither told yet.
      await inTurn(
        JSON.stringify([subscriptionKey(recipient, target), event.eventId]),
        async () => {
          const { ref, notified } = await keeper.keep(recipient, target, event)
          if (notified) return
          // Marked only now. If the process stops before, the event is told when it comes again.
          if (await send(recipient, { text: formatEventRef(ref), id: ref.id })) {
            await keeper.markNotified(recipient.principal, ref.id).catch(onError)
          }
        },
      )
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
