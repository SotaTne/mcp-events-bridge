import { MemoryStorage } from './memory-storage'
import { Records } from './records'
import { dropExpiredPrevious, rotate, type KeyRecord } from './rotation'
import type { WebhookSecretStore } from './secret-store'
import type { TransactionalStorage } from './storage'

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

const pendingKeys = new Records<PendingRecord>('pending:')
const subscriptionKeys = new Records<KeyRecord>('subscription:')

// The digest keeps the raw secret out of key names.
async function digest(secret: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))
  const hex = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0'))
  return hex.join('')
}

// Keeps a key pending until its subscription is granted, then under the subscription's ID.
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
    const pendingId = await digest(secret)
    const expiresAt = Date.now() + this.#pendingTtlMs
    await this.#storage.transaction((tx) => pendingKeys.put(tx, pendingId, { secret, expiresAt }))
  }

  /** Unexpired pending secrets. */
  async pending(): Promise<string[]> {
    const records = await this.#storage.transaction((tx) => pendingKeys.list(tx))
    return records.map(({ secret }) => secret)
  }

  async discard(secret: string): Promise<void> {
    const pendingId = await digest(secret)
    await this.#storage.transaction((tx) => pendingKeys.delete(tx, pendingId))
  }

  async bind(id: string, secret: string, refreshBefore: string | null): Promise<void> {
    const pendingId = await digest(secret)
    await this.#storage.transaction(async (tx) => {
      const old = await subscriptionKeys.get(tx, id)
      await subscriptionKeys.put(tx, id, rotate(old, secret, refreshBefore))
      await pendingKeys.delete(tx, pendingId)
    })
  }

  /** The current key, and the previous one during its grace period. None once the subscription ended. */
  forSubscription(id: string): Promise<string[] | undefined> {
    return this.#storage.transaction(async (tx) => {
      const stored = await subscriptionKeys.get(tx, id)
      if (!stored) return undefined
      const record = dropExpiredPrevious(stored)
      if (record !== stored) await subscriptionKeys.put(tx, id, record)
      return record.previous ? [record.current, record.previous.secret] : [record.current]
    })
  }

  async delete(id: string): Promise<void> {
    await this.#storage.transaction((tx) => subscriptionKeys.delete(tx, id))
  }
}
