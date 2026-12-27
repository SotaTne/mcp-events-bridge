import type { EventOccurrence } from '@modelcontextprotocol/client/ext/events'
import type { EventKeeperByPrincipal } from './event-keeper-by-principal'
import type { OptionsForEveryMode, SubscriptionEnd, SubscriptionOptions } from './types'

/** Where a subscriber hands what comes from the server. */
export interface EventDelivery {
  /** Rejects only when the event could not be kept, since sending it again helps only then. */
  deliver: (principal: string, event: EventOccurrence) => Promise<void>
  /** Some events of this type may have been missed. */
  reportGap: (eventTypeName: string) => void
  reportEnd: (end: SubscriptionEnd) => void
}

type EventDeliveryOptions = Pick<
  SubscriptionOptions,
  'notify' | 'onNotifyFail' | 'onSubscriptionEnd'
> &
  Pick<Required<OptionsForEveryMode>, 'onError'> & { keeper: EventKeeperByPrincipal }

/** Keeps each event, and tells the application about it and about the end of a subscription. */
export function createEventDelivery({
  keeper,
  notify,
  onNotifyFail,
  onSubscriptionEnd,
  onError,
}: EventDeliveryOptions): EventDelivery {
  return {
    async deliver(principal, { name, data, eventId, timestamp }) {
      const ref = await keeper.keep(principal, { name, data, eventId, timestamp })
      try {
        await notify(ref, { principal })
      } catch (error) {
        if (!onNotifyFail) return onError(error as Error)
        const tellApplication = async () => onNotifyFail(error as Error, { principal, ref })
        await tellApplication().catch(onError)
      }
    },
    reportGap(eventTypeName) {
      onError(new Error(`Some ${eventTypeName} events may have been missed`))
    },
    reportEnd(end) {
      if (onSubscriptionEnd) {
        const tellApplication = async () => onSubscriptionEnd(end)
        tellApplication().catch(onError)
      } else if (end.error) onError(end.error)
    },
  }
}
