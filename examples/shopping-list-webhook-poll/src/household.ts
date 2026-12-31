import { DurableObject, env } from 'cloudflare:workers'
import {
  createMuseConnector,
  refreshMusePairing,
  type MusePairing,
} from '@mcp-events-polyfill/muse-connector'
import type { UnsentMessage } from '@mcp-events-polyfill/tools'

export interface Item {
  id: number
  name: string
  addedBy: string
  addedAt: string
  done: boolean
}

const itemKey = (id: number) => `item:${String(id).padStart(9, '0')}`

/** What the household shares: the list, and what the Worker has to remember between requests. */
export class Household extends DurableObject<Cloudflare.Env> {
  readonly #kv = this.ctx.storage.kv

  // For the subscriptions, and the events agents were told of.
  get(key: string): unknown {
    return this.#kv.get(key)
  }
  put(key: string, value: unknown): void {
    this.#kv.put(key, value)
  }
  delete(key: string): boolean {
    return this.#kv.delete(key)
  }
  all<T>(prefix: string): T[] {
    return [...this.#kv.list<T>({ prefix })].map(([, value]) => value)
  }

  list(): { items: Item[]; lastId: number } {
    return { items: this.all('item:'), lastId: this.#kv.get('last-id') ?? 0 }
  }
  add(name: string, addedBy: string): Item {
    const id = this.list().lastId + 1
    const item = { id, name, addedBy, addedAt: new Date().toISOString(), done: false }
    this.#kv.put('last-id', id)
    this.#kv.put(itemKey(id), item)
    return item
  }
  setDone(id: number, done: boolean): void {
    const item = this.#kv.get<Item>(itemKey(id))
    if (item) this.#kv.put(itemKey(id), { ...item, done })
  }
  remove(id: number): void {
    this.#kv.delete(itemKey(id))
  }

  /** Muse sleeps when nobody uses it, so an alarm sends the message, and again if that fails. */
  async tellMuse(message: UnsentMessage): Promise<void> {
    this.#kv.put(`unsent:${message.id}`, message)
    await this.ctx.storage.setAlarm(Date.now())
  }

  /** When this throws, Workers runs it again, waiting longer each time, for about 2 minutes. */
  override async alarm(): Promise<void> {
    const send = async (message: UnsentMessage) => {
      const pairing = musePairings(this.env).get(message.principal)
      if (pairing) await createMuseConnector(this.#latest(pairing)).sendMessage(message)
      this.#kv.delete(`unsent:${message.id}`)
    }
    await Promise.all(this.all<UnsentMessage>('unsent:').map(send))
  }

  /** The tokens change with every refresh, so the latest are kept here. */
  #latest(pairing: MusePairing): MusePairing {
    return this.#kv.get(`muse:${pairing.refreshToken}`) ?? pairing
  }

  async refreshPairings(): Promise<void> {
    const refresh = async (pairing: MusePairing) => {
      const refreshed = await refreshMusePairing(this.#latest(pairing))
      this.#kv.put(`muse:${pairing.refreshToken}`, refreshed)
    }
    await Promise.all([...musePairings(this.env).values()].map(refresh))
  }
}

export const musePairings = ({ MUSE_PAIRINGS }: Cloudflare.Env) =>
  new Map<string, MusePairing>(Object.entries(JSON.parse(MUSE_PAIRINGS)))

/** For the Worker. There is one for everybody. */
export const household = () => env.HOUSEHOLD.getByName('only')
