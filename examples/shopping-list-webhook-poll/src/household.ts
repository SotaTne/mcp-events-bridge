import { DurableObject, env } from 'cloudflare:workers'
import {
  createMuseConnector,
  refreshMusePairing,
  type MusePairing,
} from '@mcp-events-polyfill/muse-connector'
import type { BridgeEventStore, UnsentMessage } from '@mcp-events-polyfill/tools'
import type { WebhookSubscriptionRecord } from '@modelcontextprotocol/server/ext/events'

type StoredEvent = Parameters<BridgeEventStore['putIfAbsent']>[1]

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
  readonly #storage = this.ctx.storage

  async list(): Promise<{ items: Item[]; lastId: number }> {
    const items = await this.#storage.list<Item>({ prefix: 'item:' })
    return { items: [...items.values()], lastId: (await this.#storage.get('last-id')) ?? 0 }
  }

  async add(name: string, addedBy: string): Promise<Item> {
    const id = ((await this.#storage.get<number>('last-id')) ?? 0) + 1
    const item = { id, name, addedBy, addedAt: new Date().toISOString(), done: false }
    await this.#storage.put({ 'last-id': id, [itemKey(id)]: item })
    return item
  }

  async setDone(id: number, done: boolean): Promise<void> {
    const item = await this.#storage.get<Item>(itemKey(id))
    if (item) await this.#storage.put(itemKey(id), { ...item, done })
  }

  async remove(id: number): Promise<void> {
    await this.#storage.delete(itemKey(id))
  }

  // Who subscribed to what.
  async subscriptions(): Promise<WebhookSubscriptionRecord[]> {
    const records = await this.#storage.list<WebhookSubscriptionRecord>({ prefix: 'subscription:' })
    return [...records.values()]
  }

  putSubscription(record: WebhookSubscriptionRecord): Promise<void> {
    return this.#storage.put(`subscription:${record.id}`, record)
  }

  deleteSubscription(id: string): Promise<boolean> {
    return this.#storage.delete(`subscription:${id}`)
  }

  // The events agents were told of, to read later.
  async putEvent(key: string, event: StoredEvent): Promise<{ notified: boolean }> {
    if (!(await this.#storage.get(`event:${key}`))) await this.#storage.put(`event:${key}`, event)
    return { notified: (await this.#storage.get(`notified:${key}`)) ?? false }
  }

  markNotified(key: string): Promise<void> {
    return this.#storage.put(`notified:${key}`, true)
  }

  async event(key: string): Promise<StoredEvent | null> {
    return (await this.#storage.get<StoredEvent>(`event:${key}`)) ?? null
  }

  /** Muse sleeps when nobody uses it, so an alarm sends the message, and again if that fails. */
  async tellMuse(message: UnsentMessage): Promise<void> {
    await this.#storage.put(`unsent:${message.id}`, message)
    await this.#storage.setAlarm(Date.now())
  }

  /** When this throws, Workers runs it again, waiting longer each time, for about 2 minutes. */
  override async alarm(): Promise<void> {
    const unsent = await this.#storage.list<UnsentMessage>({ prefix: 'unsent:' })
    const send = async ([key, message]: [string, UnsentMessage]) => {
      const pairing = musePairings(this.env).get(message.principal)
      if (pairing) await createMuseConnector(await this.#latest(pairing)).sendMessage(message)
      await this.#storage.delete(key)
    }
    await Promise.all([...unsent].map(send))
  }

  /** The tokens change with every refresh, so the latest are kept here. */
  async #latest(pairing: MusePairing): Promise<MusePairing> {
    return (await this.#storage.get(`muse:${pairing.refreshToken}`)) ?? pairing
  }

  async refreshPairings(): Promise<void> {
    const refresh = async (pairing: MusePairing) => {
      const refreshed = await refreshMusePairing(await this.#latest(pairing))
      await this.#storage.put(`muse:${pairing.refreshToken}`, refreshed)
    }
    await Promise.all([...musePairings(this.env).values()].map(refresh))
  }
}

export const musePairings = ({ MUSE_PAIRINGS }: Cloudflare.Env) =>
  new Map<string, MusePairing>(Object.entries(JSON.parse(MUSE_PAIRINGS)))

/** For the Worker. There is one for everybody. */
export const household = () => env.HOUSEHOLD.getByName('only')
