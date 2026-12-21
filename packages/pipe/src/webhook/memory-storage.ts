import type { SecretTransaction, TransactionalStorage } from './storage'

// Runs transactions one at a time and applies their writes only on success.
export class MemoryStorage implements TransactionalStorage {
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
