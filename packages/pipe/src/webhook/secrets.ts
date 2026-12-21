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

type KeyRecord = { current: string; previous?: string; previousExpiresAt: number }

function rotate(old: KeyRecord | undefined, current: string): KeyRecord {
  return { current, previous: old?.current, previousExpiresAt: Date.now() + graceMs }
}

function activeKeys(record: KeyRecord): string[] {
  if (record.previous && Date.now() < record.previousExpiresAt)
    return [record.current, record.previous]
  return [record.current]
}

export interface SecretTransaction {
  get(key: string): Promise<string | null | undefined>
  put(key: string, value: string): Promise<void>
  delete(key: string): Promise<unknown>
  /** All matching entries, including subsequent pages. */
  list(prefix: string): Promise<Iterable<readonly [string, string]>>
}

/** Serializable transactions with rollback and immediate visibility on commit. */
export interface TransactionalStorage {
  transaction<T>(run: (tx: SecretTransaction) => Promise<T>): Promise<T>
}

async function pendingKey(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  )
  return `pending:${hex}`
}

export interface WebhookSecretsOptions {
  storage: TransactionalStorage
  /** Pending challenge lifetime in milliseconds. Defaults to five minutes. */
  pendingTtlMs?: number
}

export function createWebhookSecrets({
  storage,
  pendingTtlMs = 300_000,
}: WebhookSecretsOptions): WebhookSecretStore {
  if (!Number.isSafeInteger(pendingTtlMs) || pendingTtlMs <= 0) {
    throw new RangeError('pendingTtlMs must be a positive safe integer')
  }
  return {
    async prepare(secret) {
      const key = await pendingKey(secret)
      const expiresAt = Date.now() + pendingTtlMs
      await storage.transaction((tx) => tx.put(key, JSON.stringify({ secret, expiresAt })))
    },
    pending() {
      return storage.transaction(async (tx) => {
        const secrets: string[] = []
        const entries = await tx.list('pending:')
        const now = Date.now()
        for (const [key, raw] of entries) {
          const { secret, expiresAt }: { secret: string; expiresAt: number } = JSON.parse(raw)
          if (expiresAt > now) secrets.push(secret)
          else await tx.delete(key)
        }
        return secrets
      })
    },
    async discard(secret) {
      const key = await pendingKey(secret)
      await storage.transaction((tx) => tx.delete(key))
    },
    async bind(id, secret) {
      const pending = await pendingKey(secret)
      const key = `subscription:${id}`
      await storage.transaction(async (tx) => {
        const raw = await tx.get(key)
        const old: KeyRecord | undefined = raw == null ? undefined : JSON.parse(raw)
        if (old?.current !== secret) {
          await tx.put(key, JSON.stringify(rotate(old, secret)))
        }
        await tx.delete(pending)
      })
    },
    forSubscription(id) {
      const key = `subscription:${id}`
      return storage.transaction(async (tx) => {
        const raw = await tx.get(key)
        if (raw == null) return undefined
        const record: KeyRecord = JSON.parse(raw)
        const keys = activeKeys(record)
        if (record.previous && keys.length === 1) {
          delete record.previous
          await tx.put(key, JSON.stringify(record))
        }
        return keys
      })
    },
    async delete(id) {
      await storage.transaction((tx) => tx.delete(`subscription:${id}`))
    },
  }
}

/** A single-process store. Pending keys expire like in createWebhookSecrets. */
export function createMemoryWebhookSecrets(
  options: Omit<WebhookSecretsOptions, 'storage'> = {},
): WebhookSecretStore {
  return createWebhookSecrets({ ...options, storage: memoryStorage() })
}

// Runs transactions one at a time and applies their writes only on success.
function memoryStorage(): TransactionalStorage {
  const records = new Map<string, string>()
  let queue: Promise<unknown> = Promise.resolve()
  return {
    transaction(run) {
      const result = queue.then(async () => {
        const writes = new Map<string, string | undefined>()
        const read = (key: string) => (writes.has(key) ? writes.get(key) : records.get(key))
        const value = await run({
          get: async (key) => read(key),
          put: async (key, value) => {
            writes.set(key, value)
          },
          delete: async (key) => writes.set(key, undefined),
          list: async (prefix) =>
            [...new Set([...records.keys(), ...writes.keys()])].flatMap((key) => {
              const value = key.startsWith(prefix) ? read(key) : undefined
              return value === undefined ? [] : [[key, value] as const]
            }),
        })
        for (const [key, value] of writes) {
          if (value === undefined) records.delete(key)
          else records.set(key, value)
        }
        return value
      })
      queue = result.catch(() => {})
      return result
    },
  }
}
