import { env, waitUntil } from 'cloudflare:workers'
import {
  createEventsBridge,
  registerEventsTools,
  type BridgeEventStore,
} from '@mcp-events-polyfill/tools'
import {
  createMcpHandler,
  McpServer,
  type AuthInfo,
  type ServerContext,
} from '@modelcontextprotocol/server'
import {
  EventsExtension,
  type WebhookSender,
  type WebhookSubscriptionRecord,
  type WebhookSubscriptionStore,
} from '@modelcontextprotocol/server/ext/events'
import { z } from 'zod/v4'
import { household, musePairings, type Item } from './household'
import { registerListTools } from './tools'

const memberOf = (authInfo: AuthInfo | undefined) => authInfo?.clientId ?? null
const getPrincipal = (ctx: ServerContext) => memberOf(ctx.http?.authInfo)

const read = async <T>(key: string) => ((await household().get(key)) ?? null) as T | null

const webhookStore: WebhookSubscriptionStore = {
  get: async (id) => (await read<WebhookSubscriptionRecord>(`subscription:${id}`)) ?? undefined,
  put: (record) => household().put(`subscription:${record.id}`, record),
  delete: (id) => household().delete(`subscription:${id}`),
  async *listByName(name) {
    const records: WebhookSubscriptionRecord[] = await household().all('subscription:')
    yield* records.filter((record) => record.name === name)
  },
}

const store: BridgeEventStore = {
  get: (key) => read(`event:${key}`),
  async putIfAbsent(key, event) {
    if (!(await store.get(key))) await household().put(`event:${key}`, event)
    return { notified: (await read(`notified:${key}`)) ?? false }
  },
  markNotified: (key) => household().put(`notified:${key}`, true),
}

/** Tools for agents that do not support MCP Events. */
const bridge = createEventsBridge({
  modes: ['poll', 'webhook'],
  fetch: answerMcp,
  principalOf: memberOf,
  destinationOf: () => undefined,
  createConnector({ principal }) {
    if (!musePairings(env).has(principal)) {
      throw new Error('There is no way to notify you. Use events_poll instead.')
    }
    return { sendMessage: (message) => household().tellMuse({ principal, ...message }) }
  },
  store,
  webhookStore,
  webhookMasterSecret: env.WEBHOOK_MASTER_SECRET,
})

/** To agents that support MCP Events. Workers can only reach public addresses. */
const sendWebhook: WebhookSender = async ({ url, headers, body }) => {
  const signal = AbortSignal.timeout(10_000)
  const request = { method: 'POST', headers, body, signal, redirect: 'manual' } as const
  const response = await fetch(url, request)
  return { status: response.status, body: await response.text() }
}

const definition = {
  description: 'Somebody else added something to the shopping list.',
  payloadSchema: z.object({ name: z.string(), addedBy: z.string() }),
  // Push needs a server that keeps running.
  delivery: { push: false },
} as const
const eventOf = ({ id, name, addedBy, addedAt }: Item) => ({
  eventId: `item-${id}`,
  timestamp: addedAt,
  data: { name, addedBy },
})

/** Answers `events/poll` from the list, so an agent also finds what was added while it was away. */
const pollEvents = new EventsExtension({ getPrincipal })
pollEvents.registerEvent('item.added', {
  ...definition,
  async check({ principal, maxEvents = 100 }, _, cursor) {
    const { items, lastId } = await household().list()
    if (cursor === null) return { events: [], cursor: String(lastId) }
    const added = items.filter(({ id }) => id > Number(cursor))
    const page = added.slice(0, maxEvents)
    const hasMore = added.length > page.length
    return {
      events: page.filter(({ addedBy }) => addedBy !== principal).map(eventOf),
      cursor: String(hasMore ? page.at(-1)!.id : lastId),
      hasMore,
    }
  },
})

/** Sends webhooks the moment something is added. */
const webhookEvents = new EventsExtension({
  getPrincipal,
  webhookStore,
  webhookSender: bridge.createWebhookSender({ passthrough: sendWebhook }),
  webhookTtlMs: 30 * 24 * 60 * 60 * 1000,
  // Workers go on for about 30 seconds after they answered.
  webhookRetryDelaysMs: [1000, 5000],
})
const itemAdded = webhookEvents.registerEvent('item.added', {
  ...definition,
  emitOnly: true,
  replay: false,
  match: ({ principal }, { data }) => data.addedBy !== principal,
})

export async function addItem(name: string, member: string): Promise<void> {
  await itemAdded.emit(eventOf(await household().add(name, member)))
  waitUntil(webhookEvents.settled({ signal: AbortSignal.timeout(25_000) }).catch(console.error))
}

const mcpHandler = createMcpHandler(({ requestInfo }) => {
  const isPoll = requestInfo?.headers.get('Mcp-Method') === 'events/poll'
  const server = new McpServer(
    { name: 'shopping-list', version: '1.0.0' },
    {
      extensions: [isPoll ? pollEvents : webhookEvents],
      // Otherwise agents hold a connection open.
      capabilities: { tools: { listChanged: false } },
    },
  )
  registerListTools(server, (name, ctx) => addItem(name, getPrincipal(ctx)!))
  registerEventsTools(server, bridge)
  return server
})

export function answerMcp(request: Request, authInfo: AuthInfo | undefined): Promise<Response> {
  return mcpHandler.fetch(request, { authInfo })
}
