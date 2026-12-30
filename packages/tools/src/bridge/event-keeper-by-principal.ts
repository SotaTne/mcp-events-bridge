import {
  createEventKeeper,
  type Event,
  type EventRef,
  type EventStore,
  type StoredEvent,
} from '@mcp-events-polyfill/core'
import { hashOf } from './hash'
import { canonicalJson, subscriptionKey } from './subscription-key'
import type { Recipient, SubscriptionTarget } from './types'

/** The tool an agent reads a stored event with. References name it. */
export const READ_TOOL_NAME = 'events_read_by_id'

/** Keeps stored events apart by principal, so an ID alone never reads another user's event. */
export interface EventKeeperByPrincipal {
  /**
   * Stores an event of the recipient's subscription, for the principal to read. The reference carries its ID, never its data.
   * When the same event comes to the same subscription again, it gets the same ID.
   */
  keep(recipient: Recipient, target: SubscriptionTarget, event: Event): Promise<EventRef>
  /** `null` when there is no such event, or it is another principal's. */
  read(principal: string, id: string): Promise<StoredEvent | null>
}

export function createEventKeeperByPrincipal(store: EventStore): EventKeeperByPrincipal {
  function keeperOf(principal: string, generateId?: () => string) {
    // Encoded, so that neither part can reach outside the principal's keys.
    const key = (id: string) => `${encodeURIComponent(principal)}/${encodeURIComponent(id)}`
    return createEventKeeper({
      toolName: READ_TOOL_NAME,
      ...(generateId && { generateId }),
      store: {
        put: (id, event) => store.put(key(id), event),
        get: (id) => store.get(key(id)),
      },
    })
  }

  return {
    async keep(recipient, target, event) {
      const id = await refIdOf(recipient, target, event)
      return keeperOf(recipient.principal, () => id).keep(event)
    },
    read: (principal, id) => keeperOf(principal).read(id),
  }
}

/**
 * The server says with `eventId` which event it is. The data counts too: if the server gives
 * different events the same `eventId`, neither may replace the other unread.
 * `timestamp` and `_meta` do not, as they can differ each time the same event is sent.
 */
async function refIdOf(
  recipient: Recipient,
  target: SubscriptionTarget,
  { eventId, data }: Event,
): Promise<string> {
  const subscription = subscriptionKey(recipient, target)
  return `evt_${await hashOf(canonicalJson([subscription, eventId, data]))}`
}
