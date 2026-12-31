import { DurableObject } from 'cloudflare:workers'
import {
  createMuseConnector,
  refreshMusePairing,
  type MusePairing,
} from '@mcp-events-polyfill/muse-connector'
import type { Connector, Recipient, UnsentMessage } from '@mcp-events-polyfill/tools'
import { createApp } from './app'

interface Env {
  HOUSEHOLD: DurableObjectNamespace<Household>
  /** Each member's name by their token, as JSON. */
  MEMBERS: string
  WEBHOOK_MASTER_SECRET: string
  /** The Muse pairing of each member who has one, by name, as JSON. */
  MUSE_PAIRINGS: string
}

export default {
  fetch: (request, env) => env.HOUSEHOLD.getByName('only').fetch(request),
  scheduled: (_, env) => env.HOUSEHOLD.getByName('only').refreshPairings(),
} satisfies ExportedHandler<Env>

/** Keeps the list, and what has to outlive a request. */
export class Household extends DurableObject<Env> {
  readonly #storage = this.ctx.storage
  readonly #pairings = new Map<string, MusePairing>(
    Object.entries(JSON.parse(this.env.MUSE_PAIRINGS)),
  )
  readonly #app = createApp({
    storage: this.#storage,
    members: new Map(Object.entries(JSON.parse(this.env.MEMBERS))),
    webhookMasterSecret: this.env.WEBHOOK_MASTER_SECRET,
    createConnector: (recipient) => this.#createConnector(recipient),
    onNotifyFail: (error, message) => this.#sendLater(error, message),
  })

  override async fetch(request: Request): Promise<Response> {
    return this.#app.fetch(request)
  }

  async #createConnector({ principal }: Recipient): Promise<Connector> {
    const pairing = this.#pairings.get(principal)
    if (!pairing) throw new Error('There is no way to notify you. Use events_poll instead.')
    return createMuseConnector(await this.#latest(pairing))
  }

  /** Muse sleeps when nobody uses it, and takes a while to wake up. */
  async #sendLater(error: Error, message: UnsentMessage): Promise<void> {
    console.error(`Could not notify ${message.principal}`, error)
    await this.#storage.put(`unsent:${message.id}`, message)
    await this.#storage.setAlarm(Date.now() + 2000)
  }

  /** When this throws, Workers runs it again, waiting longer each time, for about 2 minutes. */
  override async alarm(): Promise<void> {
    const unsent = await this.#storage.list<UnsentMessage>({ prefix: 'unsent:' })
    const sendAgain = async ([key, message]: [string, UnsentMessage]) => {
      await (await this.#createConnector(message)).sendMessage(message)
      await this.#storage.delete(key)
    }
    await Promise.all([...unsent].map(sendAgain))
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
    await Promise.all([...this.#pairings.values()].map(refresh))
  }
}
