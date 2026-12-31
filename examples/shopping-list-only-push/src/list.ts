import { open } from 'lowdb'

export interface Item {
  id: number
  name: string
  addedBy: string
  done: boolean
}

export type List = ReturnType<typeof openList>

/** Keeps the list in a file. */
export function openList(file: string) {
  const db = open(file, { lastId: 0, items: [] as Item[] })
  return {
    items: () => db.data.items,
    /** Returns its ID. */
    add(name: string, addedBy: string): number {
      db.update((list) => list.items.push({ id: ++list.lastId, name, addedBy, done: false }))
      return db.data.lastId
    },
    setDone: (id: number, done: boolean) =>
      db.update(({ items }) => Object.assign(items.find((item) => item.id === id) ?? {}, { done })),
    remove: (id: number) =>
      db.update((list) => (list.items = list.items.filter((item) => item.id !== id))),
    close: () => db.close(),
  }
}
