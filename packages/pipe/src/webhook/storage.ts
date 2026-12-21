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
