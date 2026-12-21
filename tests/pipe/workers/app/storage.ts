import type { TransactionalStorage } from '@mcp-events-bridge/pipe'

export function adapt(db: DurableObjectStorage): TransactionalStorage {
  return {
    transaction: (run) =>
      db.transaction((tx) =>
        run({
          get: (key) => tx.get<string>(key),
          put: (key, value) => tx.put(key, value),
          delete: (key) => tx.delete(key),
          list: (prefix) => tx.list<string>({ prefix }),
        }),
      ),
  }
}
