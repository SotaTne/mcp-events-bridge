import { createEventsBridge, type EventsBridgeOptions } from '@mcp-events-polyfill/tools'
import type { AuthInfo, ServerContext } from '@modelcontextprotocol/server'
import { EventsExtension, type WebhookSender } from '@modelcontextprotocol/server/ext/events'
import { z } from 'zod/v4'
import type { Item, List } from './list'
import { createEventStore, createSubscriptionStore } from './stores'

type Options = Pick<
  EventsBridgeOptions<'poll' | 'webhook'>,
  'fetch' | 'createConnector' | 'onNotifyFail' | 'webhookMasterSecret'
> & { list: List; storage: DurableObjectStorage }

export const memberOf = (authInfo: AuthInfo | undefined) => authInfo?.clientId ?? null

/** Tells agents when somebody else added something, whether they support MCP Events or not. */
export function createEvents({ list, storage, ...options }: Options) {
  const webhookStore = createSubscriptionStore(storage)
  const getPrincipal = (ctx: ServerContext) => memberOf(ctx.http?.authInfo)
  const definition = {
    description: 'Somebody else added something to the shopping list.',
    payloadSchema: z.object({ name: z.string(), addedBy: z.string() }),
  }

  // The polyfill: tools for agents that do not support MCP Events.
  const bridge = createEventsBridge({
    ...options,
    modes: ['poll', 'webhook'],
    principalOf: memberOf,
    destinationOf: () => undefined,
    store: createEventStore(storage),
    webhookStore,
  })

  // A webhook goes out the moment something is added.
  const sent = new EventsExtension({
    getPrincipal,
    webhookStore,
    webhookSender: bridge.createWebhookSender({ passthrough: sendWebhook }),
    webhookTtlMs: 30 * 24 * 60 * 60 * 1000,
  })
  const itemAdded = sent.registerEvent('item.added', {
    ...definition,
    emitOnly: true,
    replay: false,
    match: ({ principal }, { data }) => data.addedBy !== principal,
  })

  // Poll and push look at the list, so they also find what was added while nobody was connected.
  const lookedUp = new EventsExtension({ getPrincipal, checkIntervalMs: 1000 })
  lookedUp.registerEvent('item.added', {
    ...definition,
    async check({ principal, maxEvents = 100 }, _, cursor) {
      const lastId = await list.lastId()
      if (cursor === null) return { events: [], cursor: String(lastId) }
      const added = (await list.read()).filter(({ id }) => id > Number(cursor))
      const page = added.slice(0, maxEvents)
      const hasMore = added.length > page.length
      return {
        events: page.filter(({ addedBy }) => addedBy !== principal).map(eventOf),
        cursor: String(hasMore ? page.at(-1)!.id : lastId),
        hasMore,
      }
    },
  })

  return {
    bridge,
    /** What answers a request with this `Mcp-Method`. */
    extensionFor: (method: string | null | undefined) =>
      method === 'events/poll' || method === 'events/stream' ? lookedUp : sent,
    tellAdded: (item: Item) => itemAdded.emit(eventOf(item)),
  }
}

const eventOf = ({ id, name, addedBy, addedAt }: Item) => ({
  eventId: `item-${id}`,
  timestamp: addedAt,
  data: { name, addedBy },
})

/** To agents that support MCP Events. Workers can only reach public addresses. */
const sendWebhook: WebhookSender = async ({ url, headers, body }) => {
  const signal = AbortSignal.timeout(10_000)
  const request = { method: 'POST', headers, body, signal, redirect: 'manual' } as const
  const response = await fetch(url, request)
  return { status: response.status, body: await response.text() }
}
