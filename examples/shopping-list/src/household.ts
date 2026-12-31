import { DurableObject } from 'cloudflare:workers'
import {
  createMuseConnector,
  refreshMusePairing,
  type MusePairing,
} from '@mcp-events-polyfill/muse-connector'
import type { Connector, SubscriptionTarget, UnsentMessage } from '@mcp-events-polyfill/tools'
import { createShoppingServer, type Item } from './shopping-server'

const RETRY_MS = 60_000
const MAX_RETRIES = 5

/** Everything the household shares. There is only one, so nothing else writes to its storage. */
export class Household extends DurableObject<{ WEBHOOK_MASTER_SECRET: string }> {
  readonly #storage = this.ctx.storage
  readonly #server = createShoppingServer({
    storage: this.#storage,
    webhookMasterSecret: this.env.WEBHOOK_MASTER_SECRET,
    createConnector: (member) => this.#createConnector(member),
    onNotifyFail: (error, message) => this.#retryLater(error, message),
  })

  answerMcp(request: Request, member: string): Promise<Response> {
    return this.#server.answerMcp(request, member)
  }

  showItems(): Promise<Item[]> {
    return this.#server.list.show()
  }

  async addItem(name: string, member: string): Promise<void> {
    await this.#server.list.add(name, member)
    // Whoever adds something does not wait until the others are told.
    this.ctx.waitUntil(this.#server.settled())
  }

  removeItem(name: string): Promise<void> {
    return this.#server.list.remove(name)
  }

  /** What an agent would have been told, for members without a Muse. Newest first. */
  async messagesFor(member: string): Promise<string[]> {
    return (await this.#storage.get(`messages:${member}`)) ?? []
  }

  subscriptionsOf(member: string) {
    return this.#server.subscriptionsOf(member)
  }

  unsubscribe(target: SubscriptionTarget, member: string): Promise<void> {
    return this.#server.unsubscribe(target, member)
  }

  async hasMuse(member: string): Promise<boolean> {
    return (await this.#storage.get(`muse:${member}`)) !== undefined
  }

  /** Says what is wrong with the pairing, if anything. */
  async connectMuse(pairing: MusePairing, member: string): Promise<string | undefined> {
    try {
      // Refreshing shows at once whether the pairing works.
      await this.#storage.put(`muse:${member}`, await refreshMusePairing(pairing))
    } catch (error) {
      return (error as Error).message
    }
  }

  async disconnectMuse(member: string): Promise<void> {
    await this.#storage.delete(`muse:${member}`)
  }

  async refreshPairings(): Promise<void> {
    for (const [key, pairing] of await this.#storage.list<MusePairing>({ prefix: 'muse:' })) {
      try {
        await this.#storage.put(key, await refreshMusePairing(pairing))
      } catch (error) {
        console.error(`Could not refresh ${key}`, error)
      }
    }
  }

  /** Sends to the member's Muse, or shows on their page what an agent would be told. */
  async #createConnector(member: string): Promise<Connector> {
    const pairing = await this.#storage.get<MusePairing>(`muse:${member}`)
    if (pairing) return createMuseConnector(pairing)
    return {
      sendMessage: async ({ text }) => {
        const latest = [text, ...(await this.messagesFor(member))].slice(0, 20)
        await this.#storage.put(`messages:${member}`, latest)
      },
    }
  }

  /** Muse sleeps when nobody uses it, and takes a while to wake up. */
  async #retryLater(error: Error, message: UnsentMessage, retries = 0): Promise<void> {
    console.error(`Could not notify ${message.principal}`, error)
    await this.#storage.put(`unsent:${message.id}`, { message, retries })
    await this.#storage.setAlarm(Date.now() + RETRY_MS)
  }

  override async alarm(): Promise<void> {
    const unsent = await this.#storage.list<Unsent>({ prefix: 'unsent:' })
    for (const [key, { message, retries }] of unsent) {
      try {
        const connector = await this.#createConnector(message.principal)
        await connector.sendMessage(message)
      } catch (error) {
        if (retries < MAX_RETRIES) {
          await this.#retryLater(error as Error, message, retries + 1)
          continue
        }
        console.error(`Gave up on notifying ${message.principal}`, error)
      }
      await this.#storage.delete(key)
    }
  }
}

interface Unsent {
  message: UnsentMessage
  retries: number
}
