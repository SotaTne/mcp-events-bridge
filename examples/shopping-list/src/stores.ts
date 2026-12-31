import type { BridgeEventStore } from '@mcp-events-polyfill/tools'
import type {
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
