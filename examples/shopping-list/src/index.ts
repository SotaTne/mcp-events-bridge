import { DurableObject } from 'cloudflare:workers'
import {
  createMuseConnector,
  refreshMusePairing,
  type MusePairing,
} from '@mcp-events-polyfill/muse-connector'
import type { Connector, UnsentMessage } from '@mcp-events-polyfill/tools'
import { createShoppingServer } from './shopping-server'

interface Env {
  HOUSEHOLD: DurableObjectNamespace<Household>
  /** Each member's name by their token, as JSON. */
  MEMBERS: string
  WEBHOOK_MASTER_SECRET: string
}

const RETRY_MS = 60_000
const MAX_RETRIES = 5

export default {
  fetch: (request, env) => householdOf(env).fetch(request),
  /** Keeps the Muse pairings working. */
  scheduled: (_, env) => householdOf(env).refreshPairings(),
} satisfies ExportedHandler<Env>

const householdOf = ({ HOUSEHOLD }: Env) => HOUSEHOLD.get(HOUSEHOLD.idFromName('only'))

/** Everything the household shares. There is only one, so nothing else writes to its storage. */
export class Household extends DurableObject<Env> {
  readonly #storage = this.ctx.storage
  readonly #server = createShoppingServer({
    storage: this.#storage,
    webhookMasterSecret: this.env.WEBHOOK_MASTER_SECRET,
    createConnector: (member) => this.#createConnector(member),
    onNotifyFail: (error, message) => this.#retryLater(error, message),
  })

  override async fetch(request: Request): Promise<Response> {
    const member = this.#memberWith(request.headers.get('Authorization'))
    if (!member) return new Response('Unknown token', { status: 401 })
    const route = `${request.method} ${new URL(request.url).pathname}`
    const { list } = this.#server
    // Whoever adds something does not wait until the others are told.
    const done = () => {
      this.ctx.waitUntil(this.#server.settled())
      return new Response(null, { status: 204 })
    }
    switch (route) {
      case 'GET /api/home':
        return Response.json({
          items: await list.show(),
          notifications: await this.#notificationsOf(member),
        })
      case 'POST /api/items':
        await list.add(await nameIn(request), member)
        return done()
      case 'DELETE /api/items':
        await list.remove(await nameIn(request))
        return done()
      case 'PUT /api/muse':
        return this.#registerMuse(member, await request.json())
      default:
        return this.#server.answerMcp(request, member)
    }
  }

  #memberWith(authorization: string | null): string | undefined {
    const members = new Map<string, string>(Object.entries(JSON.parse(this.env.MEMBERS)))
    return members.get(authorization?.replace(/^Bearer /, '') ?? '')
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

  async #registerMuse(member: string, pairing: MusePairing): Promise<Response> {
    try {
      // Refreshing shows at once whether the pairing works.
      await this.#storage.put(`muse:${member}`, await refreshMusePairing(pairing))
      return new Response(null, { status: 204 })
    } catch (error) {
      return new Response((error as Error).message, { status: 400 })
    }
  }

  /** Sends to the member's Muse, or shows on their page what an agent would be told. */
  async #createConnector(member: string): Promise<Connector> {
    const pairing = await this.#storage.get<MusePairing>(`muse:${member}`)
    if (pairing) return createMuseConnector(pairing)
    return {
      sendMessage: async ({ text }) => {
        const latest = [text, ...(await this.#notificationsOf(member))].slice(0, 20)
        await this.#storage.put(`notifications:${member}`, latest)
      },
    }
  }

  async #notificationsOf(member: string): Promise<string[]> {
    return (await this.#storage.get(`notifications:${member}`)) ?? []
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

async function nameIn(request: Request): Promise<string> {
  const { name } = await request.json<{ name: string }>()
  return name
}
