import type { SecretTransaction, TransactionalStorage } from './storage'

type Entry = { value: string; expiresAt?: number }

// Runs transactions one at a time and applies their writes only on success.
// Each write also deletes the expired entries, so they cannot pile up.
export class MemoryStorage implements TransactionalStorage {
  readonly #records = new Map<string, Entry>()
  #queue: Promise<unknown> = Promise.resolve()

  transaction<T>(run: (tx: SecretTransaction) => Promise<T>): Promise<T> {
    const result = this.#queue.then(() => this.#apply(run))
    this.#queue = result.catch(() => {})
    return result
  }

  async #apply<T>(run: (tx: SecretTransaction) => Promise<T>): Promise<T> {
    const records = this.#records
    // undefined marks a deletion.
    const writes = new Map<string, Entry | undefined>()
    const read = (key: string) => (writes.has(key) ? writes.get(key) : records.get(key))?.value
    const value = await run({
      get: async (key) => read(key),
      put: async (key, value, expiresAt) => {
        writes.set(key, { value, expiresAt })
      },
      delete: async (key) => writes.set(key, undefined),
      list: async (prefix) =>
        [...new Set([...records.keys(), ...writes.keys()])].flatMap((key) => {
          const value = key.startsWith(prefix) ? read(key) : undefined
          return value === undefined ? [] : [[key, value] as const]
        }),
    })
    for (const [key, entry] of writes) {
      if (entry === undefined) records.delete(key)
      else records.set(key, entry)
    }
    if (writes.size > 0) {
      const now = Date.now()
      for (const [key, { expiresAt }] of records) {
        if (expiresAt !== undefined && expiresAt <= now) records.delete(key)
      }
    }
    return value
  }
}
