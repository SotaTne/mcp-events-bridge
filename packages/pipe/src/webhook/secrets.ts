import type { WebhookSecrets } from '@modelcontextprotocol/client/ext/events'

type Write = void | Promise<void>

export interface WebhookSecretStore extends WebhookSecrets {
  prepare(secret: string): Write
  /** Atomically move the pending key to this ID, retaining the old key during rotation. */
  bind(id: string, secret: string): Write
  discard(secret: string): Write
  delete(id: string): Write
}

// Matches the rotation grace period of EventsExtension 2.6.
const graceMs = 300_000

export function createMemoryWebhookSecrets(): WebhookSecretStore {
  const pending = new Set<string>()
  const keys = new Map<string, { current: string; previous?: string; previousExpiresAt: number }>()
  return {
    prepare(secret) {
      pending.add(secret)
    },
    pending() {
      return pending.values()
    },
    discard(secret) {
      pending.delete(secret)
    },
    bind(id, secret) {
      const old = keys.get(id)
      if (old?.current !== secret)
        keys.set(id, {
          current: secret,
          previous: old?.current,
          previousExpiresAt: Date.now() + graceMs,
        })
      pending.delete(secret)
    },
    forSubscription(id) {
      const record = keys.get(id)
      if (!record) return undefined
      if (record.previous && Date.now() < record.previousExpiresAt)
        return [record.current, record.previous]
      delete record.previous
      return [record.current]
    },
    delete(id) {
      keys.delete(id)
    },
  }
}
