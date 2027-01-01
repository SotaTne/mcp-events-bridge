import {
  createEventInbox,
  type Event,
  type EventRef,
  type StoredEvent,
} from '@mcp-events-polyfill/core'
import { hashOf } from './hash'
import { canonicalJson, subscriptionKey } from './subscription-key'
import type { BridgeEventStore, Recipient, SubscriptionTarget } from './types'

/** The tool an agent reads a stored event with. References name it. */
export const READ_TOOL_NAME = 'events_read_by_id'

/** Keeps stored events apart by principal, so an ID alone never reads another user's event. */
export interface EventInboxByPrincipal {
  /**
   * Stores an event of the recipient's subscription, for the principal to read. The reference
   * carries its ID, never its data. When the same event comes to the same subscription again, it
   * gets the same ID, and `notified` says whether the recipient was told of it.
   */
  put(
    recipient: Recipient,
    target: SubscriptionTarget,
    event: Event,
  ): Promise<{ ref: EventRef; notified: boolean }>
  /** The recipient was told of the principal's event. */
  markNotified(principal: string, id: string): Promise<void>
  /** `null` when there is no such event, or it is another principal's. */
  read(principal: string, id: string): Promise<StoredEvent | null>
}

export function createEventInboxByPrincipal(store: BridgeEventStore): EventInboxByPrincipal {
  return {
    async put(recipient, target, event) {
      const id = await refIdOf(recipient, target, event)
      const key = keyOf(recipient.principal, id)
      let notified = false
      const inbox = createEventInbox({
        toolName: READ_TOOL_NAME,
        generateId: () => id,
        store: {
          put: async (_, stored) => void ({ notified } = await store.putIfAbsent(key, stored)),
          get: () => store.get(key),
        },
      })
      const ref = await inbox.put(event)
      return { ref, notified }
    },
    markNotified: async (principal, id) => store.markNotified(keyOf(principal, id)),
    read: async (principal, id) => store.get(keyOf(principal, id)),
  }
}

/**
 * Where the store has an event. The principal is in it because an agent may read any ID it likes:
 * someone else's then leads to nothing. Encoded, because an ID such as `../alice/evt_1` would
 * otherwise get out of the principal's place in a store that takes keys for paths.
 */
const keyOf = (principal: string, id: string) =>
  `${encodeURIComponent(principal)}/${encodeURIComponent(id)}`

/** The part of such a key that is the same for all of a principal's events, and nobody else's. */
export const ownerOf = (key: string) => key.slice(0, key.indexOf('/'))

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
