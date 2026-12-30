import type { StoredEvent } from '@mcp-events-polyfill/core'
import type { BridgeEventStore } from './types'

const MAX_EVENTS = 1000

/** Keeps the latest events in this process's memory. */
export function createMemoryEventStore(): BridgeEventStore {
  const entries = new Map<string, { event: StoredEvent; notified: boolean }>()

  return {
    async putIfAbsent(key, event) {
      const known = entries.get(key)
      if (known) return { notified: known.notified }
      // Copied both ways, as a real store serializes: later changes to an object must not leak in.
      entries.set(key, { event: structuredClone(event), notified: false })
      if (entries.size > MAX_EVENTS) entries.delete(entries.keys().next().value!)
      return { notified: false }
    },
    async markNotified(key) {
      const known = entries.get(key)
      if (known) known.notified = true
    },
    async get(key) {
      const known = entries.get(key)
      return known ? structuredClone(known.event) : null
    },
  }
}
