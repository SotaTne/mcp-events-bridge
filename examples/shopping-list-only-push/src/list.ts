import { existsSync, readFileSync, writeFileSync } from 'node:fs'

export interface Item {
  id: number
  name: string
  addedBy: string
  done: boolean
}

export type List = ReturnType<typeof createList>

/** Keeps the list in a file. */
export function createList(file: string) {
  let saved: { lastId: number; items: Item[] } = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8'))
    : { lastId: 0, items: [] }

  function save(items: Item[], lastId = saved.lastId): void {
    saved = { lastId, items }
    writeFileSync(file, JSON.stringify(saved))
  }

  return {
    items: () => saved.items,
    add(name: string, addedBy: string): Item {
      const item = { id: saved.lastId + 1, name, addedBy, done: false }
      save([...saved.items, item], item.id)
      return item
    },
    setDone: (id: number, done: boolean) =>
      save(saved.items.map((item) => (item.id === id ? { ...item, done } : item))),
    remove: (id: number) => save(saved.items.filter((item) => item.id !== id)),
  }
}
