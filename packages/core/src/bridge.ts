import type { Event, StoredEvent } from './event'
import type { EventRef } from './event-ref'
import type { EventStore } from './event-store'
import { createMemoryStore } from './memory-store'
import { assertValidEventName, assertValidToolName } from './validation'

export const DEFAULT_TOOL_NAME = 'events_fetch'

export interface BridgeOptions {
  store?: EventStore
  toolName?: string
}

export interface Bridge {
  readonly toolName: string
  publish<T = unknown>(event: Event<T>): Promise<EventRef>
  fetch(id: string): Promise<StoredEvent | null>
}

export function createBridge(options?: BridgeOptions): Bridge {
  const toolName = options?.toolName ?? DEFAULT_TOOL_NAME
  assertValidToolName(toolName)

  const store = options?.store ?? createMemoryStore()

  return {
    toolName,
    async publish<T = unknown>(event: Event<T>): Promise<EventRef> {
      assertValidEventName(event.name)

      const id = `evt_${globalThis.crypto.randomUUID()}`
      const stored: StoredEvent<T> = {
        id,
        name: event.name,
        data: event.data,
        receivedAt: new Date().toISOString(),
        ...(event.eventId !== undefined ? { eventId: event.eventId } : {}),
        ...(event.timestamp !== undefined ? { timestamp: event.timestamp } : {}),
      }

      await store.put(id, stored)

      return {
        id,
        name: event.name,
        tool: toolName,
      }
    },
    async fetch(id: string): Promise<StoredEvent | null> {
      return store.get(id)
    },
  }
}
