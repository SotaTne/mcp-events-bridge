import { createBridge, type EventStore, type StoredEvent } from '@mcp-events-bridge/core'
import type { EventOccurrence } from '@modelcontextprotocol/client/ext/events'
import type { OnPublish } from './types'

export const FETCH_TOOL_NAME = 'events_fetch'

/** Keeps delivered events apart by principal, so an ID alone never reads another user's event. */
export interface EventBox {
  /** Stores the event for the principal, then tells them. */
  deliver(principal: string, event: EventOccurrence): Promise<void>
  fetch(principal: string, id: string): Promise<StoredEvent | null>
}

export function createEventBox(store: EventStore, onPublish: OnPublish): EventBox {
  function boxOf(principal: string) {
    // Encoded, so that neither part can reach outside the principal's keys.
    const key = (id: string) => `${encodeURIComponent(principal)}/${encodeURIComponent(id)}`
    return createBridge({
      toolName: FETCH_TOOL_NAME,
      store: {
        put: (id, event) => store.put(key(id), event),
        get: (id) => store.get(key(id)),
      },
    })
  }

  return {
    async deliver(principal, { name, data, eventId, timestamp }) {
      const ref = await boxOf(principal).publish({ name, data, eventId, timestamp })
      await onPublish(ref, { principal })
    },
    fetch: (principal, id) => boxOf(principal).fetch(id),
  }
}
