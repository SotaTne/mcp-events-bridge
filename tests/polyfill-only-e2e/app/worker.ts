import type {
  DurableObjectNamespace,
  KVNamespace,
  Request as WorkerRequest,
} from '@cloudflare/workers-types'
import type { WebhookSubscriptionRecord } from '@modelcontextprotocol/server/ext/events'
import { authOf, startServer } from './server'

interface Env {
  KV: KVNamespace
  PUSH: DurableObjectNamespace
}

const target = { name: 'todo.created', arguments: { project: '仕事' } }
const alice = authOf('alice')

/** The stores of `startServer`, on a KV that every Worker shares. */
function storesOn(kv: KVNamespace) {
  const put = (key: string, value: unknown) => kv.put(key, JSON.stringify(value))
  return {
    store: {
      async putIfAbsent(id: string, event: unknown) {
        const [known, notified] = await Promise.all([
          kv.get(`event:${id}`),
          kv.get(`notified:${id}`),
        ])
        if (known === null) await put(`event:${id}`, event)
        return { notified: notified !== null }
      },
      markNotified: (id: string) => put(`notified:${id}`, true),
      get: (id: string) => kv.get<never>(`event:${id}`, 'json'),
    },
    webhookStore: {
      put: (record: WebhookSubscriptionRecord) => put(`webhook:${record.id}`, record),
      get: async (id: string) =>
        (await kv.get<WebhookSubscriptionRecord>(`webhook:${id}`, 'json')) ?? undefined,
      async delete(id: string) {
        const existed = (await kv.get(`webhook:${id}`)) !== null
        await kv.delete(`webhook:${id}`)
        return existed
      },
      async *listByName(name: string) {
        for (const { name: key } of (await kv.list({ prefix: 'webhook:' })).keys) {
          const record = await kv.get<WebhookSubscriptionRecord>(key, 'json')
          if (record?.name === name) yield record
        }
      },
    },
  }
}

/** Does what the path says, as Alice: `/subscribe?thread=...`, `/create?title=...` and so on. */
async function answer(server: ReturnType<typeof startServer>, request: { url: string }) {
  const { pathname, searchParams } = new URL(request.url)
  const _meta = { thread: searchParams.get('thread') ?? undefined }
  const operations: Record<string, () => unknown> = {
    '/subscribe': () => server.bridge.subscribe(target, alice, _meta),
    '/status': () => server.bridge.status(alice),
    '/unsubscribe': () => server.bridge.unsubscribe(target, alice, _meta),
    /** What a settings page does: it closes one that it found, wherever that goes. */
    '/close': () => server.bridge.unsubscribe(JSON.parse(searchParams.get('found')!), alice),
    '/create': () => server.create(searchParams.get('title')!),
    '/notified': () => server.notified.map(({ id }) => id),
    '/told': () => server.notified.map(({ destination }) => destination),
    '/read': () => server.bridge.read(searchParams.get('id')!, alice),
  }
  return Response.json((await operations[pathname]!()) ?? null)
}

/** Push needs a process that stays, which on Workers is a Durable Object. */
export class PushServer {
  readonly #server: ReturnType<typeof startServer>

  constructor(_state: unknown, { KV }: Env) {
    this.#server = startServer({ mode: 'push', stores: storesOn(KV) })
  }

  fetch(request: Request) {
    return answer(this.#server, request)
  }
}

let webhookServer: ReturnType<typeof startServer> | undefined

export default {
  fetch(request: WorkerRequest, { KV, PUSH }: Env) {
    if (new URL(request.url).hostname === 'push') {
      return PUSH.get(PUSH.idFromName('only')).fetch(request)
    }
    webhookServer ??= startServer({ mode: 'webhook', stores: storesOn(KV) })
    return answer(webhookServer, request)
  },
}
