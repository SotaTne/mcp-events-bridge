import {
  createEventsBridge,
  registerEventsTools,
  type Connector,
  type SubscriptionTarget,
  type UnsentMessage,
} from '@mcp-events-polyfill/tools'
import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { z } from 'zod/v4'
import { createEventStore, createSubscriptionStore } from './stores'

const MONTH_MS = 30 * 24 * 60 * 60 * 1000

export interface Item {
  name: string
  addedBy: string
}

interface Options {
  storage: DurableObjectStorage
  webhookMasterSecret: string
  /** How messages get to the agent of a member. */
  createConnector: (member: string) => Promise<Connector>
  onNotifyFail: (error: Error, message: UnsentMessage) => Promise<void>
}

/** The shopping list, its MCP server, and the bridge for agents that do not know MCP Events. */
export function createShoppingServer(options: Options) {
  const { storage } = options
  const webhookStore = createSubscriptionStore(storage)

  const bridge = createEventsBridge({
    modes: ['webhook'],
    fetch: (request, authInfo) => mcpHandler.fetch(request, { authInfo }),
    principalOf: memberOf,
    destinationOf: () => undefined,
    createConnector: ({ principal }) => options.createConnector(principal),
    onNotifyFail: options.onNotifyFail,
    store: createEventStore(storage),
    webhookStore,
    webhookMasterSecret: options.webhookMasterSecret,
  })

  const events = new EventsExtension({
    getPrincipal: (ctx) => memberOf(ctx.http?.authInfo),
    webhookStore,
    webhookSender: bridge.createWebhookSender(),
    webhookTtlMs: MONTH_MS,
  })
  const itemAdded = events.registerEvent('item.added', {
    description: 'Another member of the household added something to the shopping list.',
    payloadSchema: z.object({ name: z.string(), addedBy: z.string() }),
    emitOnly: true,
    replay: false, // Nothing stays in memory, as this may run anew for every request.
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
      await itemAdded.emit({ data: { name, addedBy } })
    },
    async remove(name: string): Promise<void> {
      const items = await list.show()
      await storage.put(
        'items',
        items.filter((item) => item.name !== name),
      )
    },
  }

  const mcpHandler = createMcpHandler(() => {
    const server = new McpServer(
      { name: 'shopping-list', version: '1.0.0' },
      { extensions: [events] },
    )
    registerEventsTools(server, bridge)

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
  })

  return {
    list,
    /** Answers an MCP request of this member. */
    answerMcp: (request: Request, member: string) =>
      mcpHandler.fetch(request, { authInfo: authInfoOf(member) }),
    subscriptionsOf: async (member: string) =>
      (await bridge.status(authInfoOf(member))).subscriptions,
    unsubscribe: (target: SubscriptionTarget, member: string) =>
      bridge.unsubscribe(target, authInfoOf(member)),
    /** Resolves once every notification so far was sent, or failed. */
    settled: () => events.settled(),
  }
}

/** The token was checked before, so only the name matters from here on. */
function authInfoOf(member: string): AuthInfo {
  return { token: '', clientId: 'household', scopes: [], extra: { member } }
}

function memberOf(authInfo: AuthInfo | undefined): string | null {
  return (authInfo?.extra?.member as string | undefined) ?? null
}
