import type { Event, StoredEvent } from './event'
import type { EventRef } from './event-ref'
import type { EventStore } from './event-store'
import { createMemoryStore } from './memory-store'
import { assertValidEventName, assertValidRefId, assertValidToolName } from './validation'

export interface EventKeeperOptions {
  toolName: string
  store?: EventStore
  generateId?: (event: Event) => string
}

export interface EventKeeper {
  readonly toolName: string
  keep<T = unknown>(event: Event<T>): Promise<EventRef>
  read(id: string): Promise<StoredEvent | null>
}

function defaultGenerateId(): string {
  return `evt_${globalThis.crypto.randomUUID()}`
}

export function createEventKeeper(options: EventKeeperOptions): EventKeeper {
  const toolName = options?.toolName
  assertValidToolName(toolName)

  if (options.generateId !== undefined && typeof options.generateId !== 'function') {
    throw new TypeError('Invalid generateId: expected a function')
  }

  const store = options.store ?? createMemoryStore()
  const generateId = options.generateId ?? defaultGenerateId

  return {
    toolName,
    async keep<T = unknown>(event: Event<T>): Promise<EventRef> {
      assertValidEventName(event.name)

      const refId = generateId(event)
      assertValidRefId(refId)

      const stored: StoredEvent<T> = {
        refId,
        name: event.name,
        data: event.data,
        receivedAt: new Date().toISOString(),
        ...(event.eventId !== undefined ? { eventId: event.eventId } : {}),
        ...(event.timestamp !== undefined ? { timestamp: event.timestamp } : {}),
        ...(event._meta !== undefined ? { _meta: event._meta } : {}),
      }

      await store.put(refId, stored)

      return {
        id: refId,
        name: event.name,
        tool: toolName,
      }
    },
    async read(id: string): Promise<StoredEvent | null> {
      return store.get(id)
    },
  }
}
