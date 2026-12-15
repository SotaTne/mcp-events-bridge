import type { StoredEvent } from './event'
import type { EventStore } from './event-store'

export const DEFAULT_MAX_ENTRIES = 1000

export interface MemoryStoreOptions {
  maxEntries?: number
}

export function createMemoryStore(options?: MemoryStoreOptions): EventStore {
  const maxEntries = options?.maxEntries ?? DEFAULT_MAX_ENTRIES
  if (
    maxEntries !== Number.POSITIVE_INFINITY &&
    (!Number.isInteger(maxEntries) || maxEntries < 1)
  ) {
    throw new TypeError('Invalid maxEntries: expected a positive integer or Infinity')
  }

  const entries = new Map<string, StoredEvent>()

  return {
    async put(id: string, event: StoredEvent): Promise<void> {
      if (entries.has(id)) {
        entries.delete(id)
      }
      // Copy, as a real store serializes: later changes to the caller's object must not leak in.
      entries.set(id, structuredClone(event))
      if (entries.size > maxEntries) {
        const oldestKey = entries.keys().next().value
        if (oldestKey !== undefined) {
          entries.delete(oldestKey)
        }
      }
    },
    async get(id: string): Promise<StoredEvent | null> {
      const event = entries.get(id)
      return event === undefined ? null : structuredClone(event)
    },
  }
}
