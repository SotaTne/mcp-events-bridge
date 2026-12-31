import { DurableObject, env } from 'cloudflare:workers'
import {
  createMuseConnector,
  refreshMusePairing,
  type MusePairing,
} from '@mcp-events-polyfill/muse-connector'
import type { BridgeEventStore, UnsentMessage } from '@mcp-events-polyfill/tools'
import type {
  WebhookSubscriptionRecord,
  WebhookSubscriptionStore,
} from '@modelcontextprotocol/server/ext/events'

export interface Item {
  id: number
  name: string
  addedBy: string
  done: boolean
}

export const pairings: Record<string, MusePairing> = JSON.parse(env.MUSE_PAIRINGS)

/** A Worker remembers nothing between requests, so everything that has to last is here. */
export class Storage extends DurableObject {
  readonly #kv = this.ctx.storage.kv

  get(key: string): object | true | undefined {
    return this.#kv.get(key)
  }
  put(key: string, value: unknown): void {
    this.#kv.put(key, value)
  }
  delete(key: string): boolean {
    return this.#kv.delete(key)
  }
  all(prefix: string): object[] {
    return [...this.#kv.list<object>({ prefix })].map(([, value]) => value)
  }

  list(): { lastId: number; items: Item[] } {
    return this.#kv.get('list') ?? { lastId: 0, items: [] }
  }
  add(name: string, addedBy: string): Item {
    const { lastId, items } = this.list()
    const item = { id: lastId + 1, name, addedBy, done: false }
    this.#kv.put('list', { lastId: item.id, items: [...items, item] })
    return item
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

  /** Muse may be asleep, and takes a while to wake up. So an alarm sends the message. */
  async sendToMuse(message: UnsentMessage): Promise<void> {
    this.#kv.put(`unsent:${message.id}`, message)
    await this.ctx.storage.setAlarm(Date.now())
  }
  /** When this throws, Workers runs it again, waiting longer each time, for about 2 minutes. */
  override async alarm(): Promise<void> {
    const send = async (message: UnsentMessage) => {
      await createMuseConnector(this.#pairing(message.principal)).sendMessage(message)
      this.#kv.delete(`unsent:${message.id}`)
    }
    await Promise.all((this.all('unsent:') as UnsentMessage[]).map(send))
  }

  /** The tokens change with every refresh. A new pairing in MUSE_PAIRINGS starts over. */
  #pairing(member: string): MusePairing {
    const pairing = pairings[member]!
    return this.#kv.get(`muse:${pairing.refreshToken}`) ?? pairing
  }
  async refreshPairings(): Promise<void> {
    const refresh = async ([member, { refreshToken }]: [string, MusePairing]) =>
      this.#kv.put(`muse:${refreshToken}`, await refreshMusePairing(this.#pairing(member)))
    await Promise.all(Object.entries(pairings).map(refresh))
  }
}

export const storage = () => env.STORAGE.getByName('only')

/** Who subscribed to what. */
export const webhookStore: WebhookSubscriptionStore = {
  get: async (id) =>
    (await storage().get(`subscription:${id}`)) as WebhookSubscriptionRecord | undefined,
  put: (record) => storage().put(`subscription:${record.id}`, record),
  delete: (id) => storage().delete(`subscription:${id}`),
  async *listByName(name) {
    const records = (await storage().all('subscription:')) as WebhookSubscriptionRecord[]
    yield* records.filter((record) => record.name === name)
  },
}

type StoredEvent = Awaited<ReturnType<BridgeEventStore['get']>>

/** The events that the polyfill told agents of, to read later. */
export const eventStore: BridgeEventStore = {
  get: async (key) => ((await storage().get(`event:${key}`)) ?? null) as StoredEvent,
  async putIfAbsent(key, event) {
    if (!(await eventStore.get(key))) await storage().put(`event:${key}`, event)
    return { notified: Boolean(await storage().get(`notified:${key}`)) }
  },
  markNotified: (key) => storage().put(`notified:${key}`, true),
}
