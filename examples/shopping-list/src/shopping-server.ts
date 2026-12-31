import {
  createEventsBridge,
  registerEventsTools,
  type Connector,
  type SubscriptionTarget,
  type UnsentMessage,
} from '@mcp-events-polyfill/tools'
import {
  createMcpHandler,
  McpServer,
  type AuthInfo,
  type ServerContext,
} from '@modelcontextprotocol/server'
import { EventsExtension, type WebhookRedelivery } from '@modelcontextprotocol/server/ext/events'
import { z } from 'zod/v4'
import { sendWebhook } from './send-webhook'
import { createEventLog, createEventStore, createSubscriptionStore } from './stores'

const MONTH_MS = 30 * 24 * 60 * 60 * 1000

const itemSchema = z.object({ name: z.string(), addedBy: z.string() })
export type Item = z.infer<typeof itemSchema>

interface Options {
  storage: DurableObjectStorage
  webhookMasterSecret: string
  /** How messages get to the agent of a member. */
  createConnector: (member: string) => Promise<Connector>
  onNotifyFail: (error: Error, message: UnsentMessage) => Promise<void>
  /** Has `redeliver` called with this after its `delayMs`. */
  redeliverLater: (redelivery: WebhookRedelivery) => Promise<void>
}

/** The shopping list, and its MCP server for agents that support MCP Events and those that do not. */
export function createShoppingServer(options: Options) {
  const { storage } = options
  const webhookStore = createSubscriptionStore(storage)

  const bridge = createEventsBridge({
    modes: ['poll', 'webhook'],
    fetch: answerMcp,
    principalOf: memberOf,
    destinationOf: () => undefined,
    createConnector: ({ principal }) => options.createConnector(principal),
    onNotifyFail: options.onNotifyFail,
    store: createEventStore(storage),
    webhookStore,
    webhookMasterSecret: options.webhookMasterSecret,
  })

  const getPrincipal = (ctx: ServerContext) => memberOf(ctx.http?.authInfo)
  const definition = {
    description: 'Another member of the household added something to the shopping list.',
    payloadSchema: itemSchema,
  }

  // Poll and push read what happened from the storage, from where the agent got to.
  const log = createEventLog<Item>(storage)
  const loggedEvents = new EventsExtension({ getPrincipal, checkIntervalMs: 1000 })
  loggedEvents.registerEvent('item.added', {
    ...definition,
    async check({ principal, maxEvents = 100 }, _, cursor) {
      const result = await log.readSince(cursor, maxEvents)
      return { ...result, events: result.events.filter(({ data }) => data.addedBy !== principal) }
    },
  })

  // Webhooks are sent the moment it happens, as nothing here stays awake to look at the log.
  // See https://ts.sdk.modelcontextprotocol.io/v2/servers/events.html#run-on-serverless-hosts
  const sentEvents = new EventsExtension({
    getPrincipal,
    webhookStore,
    webhookSender: bridge.createWebhookSender({ passthrough: sendWebhook }),
    webhookRetryQueue: options.redeliverLater,
    webhookTtlMs: MONTH_MS,
  })
  const itemAdded = sentEvents.registerEvent('item.added', {
    ...definition,
    emitOnly: true,
    replay: false,
    match: ({ principal }, { data }) => principal !== data.addedBy,
  })

  const list = {
    async show(): Promise<Item[]> {
      return (await storage.get<Item[]>('items')) ?? []
    },
    async add(name: string, addedBy: string): Promise<void> {
      const items = await list.show()
      if (items.some((item) => item.name === name)) return
      await storage.put('items', [...items, { name, addedBy }])
      await itemAdded.emit(await log.append({ name, addedBy }))
    },
    async remove(name: string): Promise<void> {
      const items = await list.show()
      await storage.put(
        'items',
        items.filter((item) => item.name !== name),
      )
    },
  }

  function createServer(extensions: EventsExtension[]): McpServer {
    const server = new McpServer(
      { name: 'shopping-list', version: '1.0.0' },
      {
        extensions,
        // Otherwise agents hold a connection open, and the Durable Object never rests.
        capabilities: { tools: { listChanged: false } },
      },
    )
    const show = async () => {
      const result = { items: await list.show() }
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result) }],
        structuredContent: result,
      }
    }
    const inputSchema = z.object({ name: z.string().min(1) })
    server.registerTool(
      'shopping_list_show',
      { description: 'Show what the household needs to buy, and who added it.' },
      show,
    )
    server.registerTool(
      'shopping_list_add',
      { description: 'Add something to buy. The others are told.', inputSchema },
      async ({ name }, ctx) => {
        await list.add(name, memberOf(ctx.http?.authInfo)!)
        return show()
      },
    )
    server.registerTool(
      'shopping_list_remove',
      { description: 'Remove what was bought, or is no longer needed.', inputSchema },
      async ({ name }) => {
        await list.remove(name)
        return show()
      },
    )
    return server
  }

  const mcpHandler = createMcpHandler(() => createServer([sentEvents]))
  const logHandler = createMcpHandler(() => createServer([loggedEvents]))
  const polyfillHandler = createMcpHandler(() => {
    const server = createServer([])
    registerEventsTools(server, bridge)
    return server
  })

  function answerMcp(request: Request, authInfo: AuthInfo | undefined): Promise<Response> {
    const readsLog = ['events/poll', 'events/stream'].includes(
      request.headers.get('Mcp-Method') ?? '',
    )
    return (readsLog ? logHandler : mcpHandler).fetch(request, { authInfo })
  }

  return {
    list,
    /** For agents that support MCP Events. */
    answerMcp: (request: Request, member: string) => answerMcp(request, authInfoOf(member)),
    /** For agents that do not. They get tools for events instead. */
    answerMcpWithPolyfill: (request: Request, member: string) =>
      polyfillHandler.fetch(request, { authInfo: authInfoOf(member) }),
    subscriptionsOf: async (member: string) =>
      (await bridge.status(authInfoOf(member))).subscriptions,
    unsubscribe: (target: SubscriptionTarget, member: string) =>
      bridge.unsubscribe(target, authInfoOf(member)),
    /** Resolves once every webhook and notification so far was sent, or failed. */
    settled: () => sentEvents.settled(),
    redeliver: (redelivery: WebhookRedelivery) => sentEvents.redeliver(redelivery),
  }
}

/** The token was checked before, so only the name matters from here on. */
function authInfoOf(member: string): AuthInfo {
  return { token: '', clientId: 'household', scopes: [], extra: { member } }
}

function memberOf(authInfo: AuthInfo | undefined): string | null {
  return (authInfo?.extra?.member as string | undefined) ?? null
}
