import type { BridgeEventStore } from '@mcp-events-polyfill/tools'
import type {
  EventResult,
  WebhookSubscriptionRecord,
  WebhookSubscriptionStore,
} from '@modelcontextprotocol/server/ext/events'

/** Who subscribed to what. It holds signing secrets, so keep the storage private. */
export function createSubscriptionStore(storage: DurableObjectStorage): WebhookSubscriptionStore {
  return {
    get: (id) => storage.get(`subscription:${id}`),
    put: (record) => storage.put(`subscription:${record.id}`, record),
    delete: (id) => storage.delete(`subscription:${id}`),
    async *listByName(name) {
      const records = await storage.list<WebhookSubscriptionRecord>({ prefix: 'subscription:' })
      for (const record of records.values()) if (record.name === name) yield record
    },
  }
}

/** The events the members were told of, to read later. */
export function createEventStore(storage: DurableObjectStorage): BridgeEventStore {
  return {
    async putIfAbsent(key, event) {
      if (!(await storage.get(`event:${key}`))) await storage.put(`event:${key}`, event)
      return { notified: (await storage.get(`notified:${key}`)) ?? false }
    },
    markNotified: (key) => storage.put(`notified:${key}`, true),
    get: async (key) => (await storage.get(`event:${key}`)) ?? null,
  }
}

const KEPT_ENTRIES = 1000

/** What happened, in order, for those who come and ask. It keeps the latest 1,000 entries. */
export function createEventLog<T extends Record<string, unknown>>(storage: DurableObjectStorage) {
  const keyOf = (position: number) => `log:${String(position).padStart(12, '0')}`
  const lastPosition = async () => (await storage.get<number>('log-position')) ?? 0

  return {
    async append(data: T) {
      const position = (await lastPosition()) + 1
      const entry = { eventId: crypto.randomUUID(), timestamp: new Date().toISOString(), data }
      await storage.put({ 'log-position': position, [keyOf(position)]: entry })
      await storage.delete(keyOf(position - KEPT_ENTRIES))
      return entry
    },
    /** From now on without a cursor. */
    async readSince(cursor: string | null, limit: number): Promise<EventResult<T>> {
      const last = await lastPosition()
      if (cursor === null) return { events: [], cursor: String(last) }
      const oldest = Math.max(last - KEPT_ENTRIES, 0)
      const start = Math.max(Number(cursor) || 0, oldest)
      const entries = await storage.list<EventResult<T>['events'][number]>({
        prefix: 'log:',
        startAfter: keyOf(start),
        limit,
      })
      const position = start + entries.size
      return {
        events: [...entries.values()],
        cursor: String(position),
        hasMore: position < last,
        truncated: Number(cursor) < oldest,
      }
    },
  }
}
