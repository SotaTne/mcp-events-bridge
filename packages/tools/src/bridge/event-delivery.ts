import type { EventOccurrence } from '@modelcontextprotocol/client/ext/events'
import type { EventKeeperByPrincipal } from './event-keeper-by-principal'
import type {
  OptionsForEveryMode,
  SubscriptionEnd,
  SubscriptionGap,
  SubscriptionOptions,
  SubscriptionTarget,
} from './types'

/** Where a subscriber hands what comes from the server. */
export interface EventDelivery {
  /** Rejects only when the event could not be kept, since sending it again helps only then. */
  deliver: (principal: string, target: SubscriptionTarget, event: EventOccurrence) => Promise<void>
  reportGap: (gap: SubscriptionGap) => void
  reportEnd: (end: SubscriptionEnd) => void
}

type EventDeliveryOptions = Pick<
  SubscriptionOptions,
  'notify' | 'onNotifyFail' | 'onSubscriptionGap' | 'onSubscriptionEnd'
> &
  Pick<Required<OptionsForEveryMode>, 'onError'> & { keeper: EventKeeperByPrincipal }

/** Keeps each event, and tells the application about it, and about gaps in and the end of a subscription. */
export function createEventDelivery({
  keeper,
  notify,
  onNotifyFail,
  onSubscriptionGap,
  onSubscriptionEnd,
  onError,
}: EventDeliveryOptions): EventDelivery {
  return {
    async deliver(principal, target, event) {
      const ref = await keeper.keep(principal, target, event)
      try {
        await notify(ref, { principal })
      } catch (error) {
        if (!onNotifyFail) return onError(error as Error)
        const tellApplication = async () => onNotifyFail(error as Error, { principal, ref })
        await tellApplication().catch(onError)
      }
    },
    reportGap(gap) {
      if (onSubscriptionGap) {
        const tellApplication = async () => onSubscriptionGap(gap)
        tellApplication().catch(onError)
      } else onError(new Error(`Some ${gap.name} events may have been missed`))
    },
    reportEnd(end) {
      if (onSubscriptionEnd) {
        const tellApplication = async () => onSubscriptionEnd(end)
        tellApplication().catch(onError)
      } else if (end.error) onError(end.error)
    },
  }
}
