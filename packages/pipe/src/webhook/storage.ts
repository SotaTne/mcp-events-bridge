export interface SecretTransaction {
  get(key: string): Promise<string | null | undefined>
  /**
   * Past expiresAt, in epoch milliseconds, the entry is no longer used and the storage should
   * delete it, whenever suits it. Until then readers may still see it. A later put replaces it.
   */
  put(key: string, value: string, expiresAt?: number): Promise<void>
  delete(key: string): Promise<unknown>
  /** All matching entries, including subsequent pages. */
  list(prefix: string): Promise<Iterable<readonly [string, string]>>
}

/** Serializable transactions with rollback and immediate visibility on commit. */
export interface TransactionalStorage {
  transaction<T>(run: (tx: SecretTransaction) => Promise<T>): Promise<T>
}
