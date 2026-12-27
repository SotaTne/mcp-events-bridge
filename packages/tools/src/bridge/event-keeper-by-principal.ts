import {
  createEventKeeper,
  type Event,
  type EventRef,
  type EventStore,
  type StoredEvent,
} from '@mcp-events-polyfill/core'

/** The tool an agent reads a stored event with. References name it. */
export const READ_TOOL_NAME = 'events_read_by_id'

/** Keeps stored events apart by principal, so an ID alone never reads another user's event. */
export interface EventKeeperByPrincipal {
  /** Stores the event for the principal. The reference carries its ID, never its data. */
  keep(principal: string, event: Event): Promise<EventRef>
  /** `null` when there is no such event, or it is another principal's. */
  read(principal: string, id: string): Promise<StoredEvent | null>
}

export function createEventKeeperByPrincipal(store: EventStore): EventKeeperByPrincipal {
  function keeperOf(principal: string) {
    // Encoded, so that neither part can reach outside the principal's keys.
    const key = (id: string) => `${encodeURIComponent(principal)}/${encodeURIComponent(id)}`
    return createEventKeeper({
      toolName: READ_TOOL_NAME,
      store: {
        put: (id, event) => store.put(key(id), event),
        get: (id) => store.get(key(id)),
      },
    })
  }

  return {
    keep: (principal, event) => keeperOf(principal).keep(event),
    read: (principal, id) => keeperOf(principal).read(id),
  }
}
