export interface Item {
  id: number
  name: string
  addedBy: string
  addedAt: string
  done: boolean
}

export type List = ReturnType<typeof createList>

export function createList(storage: DurableObjectStorage) {
  const keyOf = (id: number) => `item:${String(id).padStart(9, '0')}`
  const lastId = async () => (await storage.get<number>('last-id')) ?? 0
  return {
    lastId,
    read: async () => [...(await storage.list<Item>({ prefix: 'item:' })).values()],
    async add(name: string, addedBy: string): Promise<Item> {
      const id = (await lastId()) + 1
      const item = { id, name, addedBy, addedAt: new Date().toISOString(), done: false }
      await storage.put({ 'last-id': id, [keyOf(id)]: item })
      return item
    },
    async setDone(id: number, done: boolean): Promise<void> {
      const item = await storage.get<Item>(keyOf(id))
      if (item) await storage.put(keyOf(id), { ...item, done })
    },
    remove: (id: number) => storage.delete(keyOf(id)),
  }
}
