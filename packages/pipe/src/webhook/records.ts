import type { SecretTransaction } from './storage'

/**
 * Reads and writes one kind of record under a key prefix. The storage holds only strings,
 * so this is the one place that turns records into them and back.
 */
export class Records<T extends { expiresAt?: number }> {
  readonly #prefix: string

  constructor(prefix: string) {
    this.#prefix = prefix
  }

  async get(tx: SecretTransaction, id: string): Promise<T | undefined> {
    const raw = await tx.get(this.#prefix + id)
    return raw == null ? undefined : this.#parse(raw)
  }

  async list(tx: SecretTransaction): Promise<T[]> {
    const entries = Array.from(await tx.list(this.#prefix))
    return entries.map(([, raw]) => this.#parse(raw)).filter((record) => record !== undefined)
  }

  put(tx: SecretTransaction, id: string, record: T): Promise<void> {
    return tx.put(this.#prefix + id, JSON.stringify(record), record.expiresAt)
  }

  delete(tx: SecretTransaction, id: string): Promise<unknown> {
    return tx.delete(this.#prefix + id)
  }

  // The storage may not have deleted an expired record yet.
  #parse(raw: string): T | undefined {
    const record: T = JSON.parse(raw)
    const expired = record.expiresAt !== undefined && record.expiresAt <= Date.now()
    return expired ? undefined : record
  }
}
