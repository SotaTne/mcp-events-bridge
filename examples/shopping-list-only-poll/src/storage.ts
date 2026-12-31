import { DurableObject, env } from 'cloudflare:workers'

export interface Item {
  id: number
  name: string
  addedBy: string
  done: boolean
}

/** A Worker remembers nothing between requests, so the list is here. */
export class Storage extends DurableObject {
  readonly #kv = this.ctx.storage.kv

  list(): { lastId: number; items: Item[] } {
    return this.#kv.get('list') ?? { lastId: 0, items: [] }
  }
  add(name: string, addedBy: string): void {
    const { lastId, items } = this.list()
    const item = { id: lastId + 1, name, addedBy, done: false }
    this.#kv.put('list', { lastId: item.id, items: [...items, item] })
  }
  toggle(id: number): void {
    const { lastId, items } = this.list()
    const toggled = items.map((item) => (item.id === id ? { ...item, done: !item.done } : item))
    this.#kv.put('list', { lastId, items: toggled })
  }
  remove(id: number): void {
    const { lastId, items } = this.list()
    this.#kv.put('list', { lastId, items: items.filter((item) => item.id !== id) })
  }
}

export const storage = () => env.STORAGE.getByName('only')
