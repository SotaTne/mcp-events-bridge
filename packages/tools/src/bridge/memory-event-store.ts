import type { StoredEvent } from '@mcp-events-polyfill/core'
import { ownerOf } from './event-inbox-by-principal'
import type { BridgeEventStore } from './types'

const MAX_EVENTS = 1000

type Entries = Map<string, { event: StoredEvent; notified: boolean }>

/**
 * Keeps the latest events in this process's memory. When it is full, whoever has the most loses
 * their oldest, so nobody can push out what another has yet to read.
 */
export function createMemoryEventStore(): BridgeEventStore {
  const entriesByOwner = new Map<string, Entries>()
  let size = 0

  const find = (key: string) => entriesByOwner.get(ownerOf(key))?.get(key)

  function forgetOne(): void {
    let most: [string, Entries] | undefined
    for (const entry of entriesByOwner) if (!most || entry[1].size > most[1].size) most = entry
    const [owner, entries] = most!
    entries.delete(entries.keys().next().value!)
    if (entries.size === 0) entriesByOwner.delete(owner)
    size -= 1
  }

  return {
    async putIfAbsent(key, event) {
      const known = find(key)
      if (known) return { notified: known.notified }
      const owner = ownerOf(key)
      const entries: Entries = entriesByOwner.get(owner) ?? new Map()
      entriesByOwner.set(owner, entries)
      // Copied both ways, as a real store serializes: later changes to an object must not leak in.
      entries.set(key, { event: structuredClone(event), notified: false })
      size += 1
      if (size > MAX_EVENTS) forgetOne()
      return { notified: false }
    },
    async markNotified(key) {
      const known = find(key)
      if (known) known.notified = true
    },
    async get(key) {
      const known = find(key)
      return known ? structuredClone(known.event) : null
    },
  }
}
