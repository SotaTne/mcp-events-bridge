import { MemoryStorage } from './memory-storage'
import { activeKeys, isExpired, rotate, type KeyRecord } from './rotation'
import type { WebhookSecretStore } from './secret-store'
import type { SecretTransaction, TransactionalStorage } from './storage'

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

type PendingRecord = { secret: string; expiresAt: number }

// The digest keeps the raw secret out of key names.
async function pendingKey(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0'))
  return `pending:${hex.join('')}`
}

function subscriptionKey(id: string): string {
  return `subscription:${id}`
}

// The storage may not have deleted an expired record yet.
async function getKeys(tx: SecretTransaction, key: string): Promise<KeyRecord | undefined> {
  const raw = await tx.get(key)
  if (raw == null) return undefined
  const record: KeyRecord = JSON.parse(raw)
  return isExpired(record) ? undefined : record
}

function putKeys(tx: SecretTransaction, key: string, record: KeyRecord): Promise<void> {
  return tx.put(key, JSON.stringify(record), record.keepUntil)
}

// Lays the store out on transactional storage: pending keys and subscription keys.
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
    await this.#storage.transaction((tx) => tx.put(key, JSON.stringify(record), record.expiresAt))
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

  async bind(id: string, secret: string, refreshBefore: string | null): Promise<void> {
    const pending = await pendingKey(secret)
    const key = subscriptionKey(id)
    await this.#storage.transaction(async (tx) => {
      await putKeys(tx, key, rotate(await getKeys(tx, key), secret, refreshBefore))
      await tx.delete(pending)
    })
  }

  /** The current key, and the previous one during its grace period. None once the subscription ended. */
  forSubscription(id: string): Promise<string[] | undefined> {
    const key = subscriptionKey(id)
    return this.#storage.transaction(async (tx) => {
      const record = await getKeys(tx, key)
      if (!record) return undefined
      const keys = activeKeys(record)
      if (record.previous && keys.length === 1) {
        delete record.previous
        await putKeys(tx, key, record)
      }
      return keys
    })
  }

  async delete(id: string): Promise<void> {
    await this.#storage.transaction((tx) => tx.delete(subscriptionKey(id)))
  }
}
