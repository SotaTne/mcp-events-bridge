import type { SecretTransaction, TransactionalStorage } from '@mcp-events-bridge/pipe'

type Entry = { value: string; expiresAt?: number }

export function adapt(db: DurableObjectStorage): TransactionalStorage {
  return { transaction: (run) => db.transaction((tx) => run(secretTransaction(tx))) }
}

function secretTransaction(tx: DurableObjectTransaction): SecretTransaction {
  return {
    get: async (key) => (await tx.get<Entry>(key))?.value,
    async put(key, value, expiresAt) {
      await deleteExpired(tx)
      await tx.put(key, { value, expiresAt })
      if (expiresAt !== undefined) await tx.put(marker(expiresAt, key), key)
    },
    delete: (key) => tx.delete(key),
    list: async (prefix) =>
      Array.from(await tx.list<Entry>({ prefix }), ([key, { value }]) => [key, value] as const),
  }
}

// Durable Object storage has no expiry of its own. Markers sort by time, so finding
// the expired entries reads only those.
function marker(expiresAt: number, key = ''): string {
  return `expires:${new Date(expiresAt).toISOString()}:${key}`
}

async function deleteExpired(tx: DurableObjectTransaction): Promise<void> {
  const now = Date.now()
  for (const [name, key] of await tx.list<string>({ prefix: 'expires:', end: marker(now) })) {
    await tx.delete(name)
    // A renewed entry has a later marker.
    const entry = await tx.get<Entry>(key)
    if (entry?.expiresAt !== undefined && entry.expiresAt <= now) await tx.delete(key)
  }
}
