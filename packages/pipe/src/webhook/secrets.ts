import type { WebhookSecrets } from '@modelcontextprotocol/client/ext/events'

type Write = void | Promise<void>

export interface WebhookSecretStore extends WebhookSecrets {
  prepare(secret: string): Write
  /** Atomically move the pending key to this ID, retaining the old key during rotation. */
  bind(id: string, secret: string): Write
  discard(secret: string): Write
  delete(id: string): Write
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

export interface WebhookSecretsOptions {
  storage: TransactionalStorage
  /** Pending challenge lifetime in milliseconds. Defaults to five minutes. */
  pendingTtlMs?: number
}

export function createWebhookSecrets(options: WebhookSecretsOptions): WebhookSecretStore {
  return new StorageWebhookSecrets(options)
}

/** A single-process store. Pending keys expire like in createWebhookSecrets. */
export function createMemoryWebhookSecrets(
  options: Omit<WebhookSecretsOptions, 'storage'> = {},
): WebhookSecretStore {
  return new StorageWebhookSecrets({ ...options, storage: new MemoryStorage() })
}

// Matches the rotation grace period of EventsExtension 2.6.
const graceMs = 300_000

type KeyRecord = { current: string; previous?: string; previousExpiresAt: number }
type PendingRecord = { secret: string; expiresAt: number }

function rotate(old: KeyRecord | undefined, current: string): KeyRecord {
  return { current, previous: old?.current, previousExpiresAt: Date.now() + graceMs }
}

function activeKeys(record: KeyRecord): string[] {
  if (record.previous && Date.now() < record.previousExpiresAt)
    return [record.current, record.previous]
  return [record.current]
}

// The digest keeps the raw secret out of key names.
async function pendingKey(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0'))
  return `pending:${hex.join('')}`
}

function subscriptionKey(id: string): string {
  return `subscription:${id}`
}

class StorageWebhookSecrets implements WebhookSecretStore {
  readonly #storage: TransactionalStorage
  readonly #pendingTtlMs: number

  constructor({ storage, pendingTtlMs = 300_000 }: WebhookSecretsOptions) {
    if (!Number.isSafeInteger(pendingTtlMs) || pendingTtlMs <= 0) {
      throw new RangeError('pendingTtlMs must be a positive safe integer')
    }
    this.#storage = storage
    this.#pendingTtlMs = pendingTtlMs
  }

  async prepare(secret: string): Promise<void> {
    const key = await pendingKey(secret)
    const record: PendingRecord = { secret, expiresAt: Date.now() + this.#pendingTtlMs }
    await this.#storage.transaction((tx) => tx.put(key, JSON.stringify(record)))
  }

  /** Unexpired pending secrets. Expired entries are removed on the way. */
  pending(): Promise<string[]> {
    return this.#storage.transaction(async (tx) => {
      const secrets: string[] = []
      const now = Date.now()
      for (const [key, raw] of await tx.list('pending:')) {
        const { secret, expiresAt }: PendingRecord = JSON.parse(raw)
        if (expiresAt > now) secrets.push(secret)
        else await tx.delete(key)
      }
      return secrets
    })
  }

  async discard(secret: string): Promise<void> {
    const key = await pendingKey(secret)
    await this.#storage.transaction((tx) => tx.delete(key))
  }

  async bind(id: string, secret: string): Promise<void> {
    const pending = await pendingKey(secret)
    const key = subscriptionKey(id)
    await this.#storage.transaction(async (tx) => {
      const raw = await tx.get(key)
      const old: KeyRecord | undefined = raw == null ? undefined : JSON.parse(raw)
      if (old?.current !== secret) await tx.put(key, JSON.stringify(rotate(old, secret)))
      await tx.delete(pending)
    })
  }

  /** The current key, and the previous one during its grace period. */
  forSubscription(id: string): Promise<string[] | undefined> {
    const key = subscriptionKey(id)
    return this.#storage.transaction(async (tx) => {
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
  }

  async delete(id: string): Promise<void> {
    await this.#storage.transaction((tx) => tx.delete(subscriptionKey(id)))
  }
}

// Runs transactions one at a time and applies their writes only on success.
class MemoryStorage implements TransactionalStorage {
  readonly #records = new Map<string, string>()
  #queue: Promise<unknown> = Promise.resolve()

  transaction<T>(run: (tx: SecretTransaction) => Promise<T>): Promise<T> {
    const result = this.#queue.then(() => this.#apply(run))
    this.#queue = result.catch(() => {})
    return result
  }

  async #apply<T>(run: (tx: SecretTransaction) => Promise<T>): Promise<T> {
    const records = this.#records
    // undefined marks a deletion.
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
  }
}
