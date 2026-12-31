import {
  createEventsBridge,
  registerEventsTools,
  type EventsBridgeOptions,
} from '@mcp-events-polyfill/tools'
import {
  createMcpHandler,
  McpServer,
  type AuthInfo,
  type ServerContext,
} from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { z } from 'zod/v4'
import type { List } from './list'

type Options = { list: List } & Pick<
  EventsBridgeOptions<'push'>,
  'createConnector' | 'onNotifyFail'
>

const memberOf = (authInfo: AuthInfo | undefined) => authInfo?.clientId ?? null
const getPrincipal = (ctx: ServerContext) => memberOf(ctx.http?.authInfo)

/** The MCP server for the agents of the household. */
export function createShoppingMcp({ list, ...options }: Options) {
  // For agents that support MCP Events, such as Claude Code.
  const events = new EventsExtension({ getPrincipal })
  const itemAdded = events.registerEvent('item.added', {
    description: 'Somebody else added something to the shopping list.',
    payloadSchema: z.object({ name: z.string(), addedBy: z.string() }),
    emitOnly: true,
    delivery: { poll: false },
    match: ({ principal }, { data }) => data.addedBy !== principal,
  })

  // For agents that do not: tools to subscribe, and messages through a connector.
  const bridge = createEventsBridge({
    ...options,
    modes: ['push'],
    fetch: answerMcp,
    principalOf: memberOf,
    destinationOf: () => undefined,
  })

  async function addItem(name: string, member: string): Promise<void> {
    const { id, addedBy } = list.add(name, member)
    await itemAdded.emit({ eventId: `item-${id}`, data: { name, addedBy } })
  }

  const mcpHandler = createMcpHandler(() => {
    const server = new McpServer(
      { name: 'shopping-list', version: '1.0.0' },
      { extensions: [events] },
    )
    const show = () => ({
      content: [{ type: 'text' as const, text: JSON.stringify(list.items()) }],
    })
    const id = z.number()
    server.registerTool('shopping_list_show', { description: 'Show the shopping list.' }, show)
    server.registerTool(
      'shopping_list_add',
      {
        description: 'Add something to buy. The others are told.',
        inputSchema: z.object({ name: z.string().min(1) }),
      },
      async ({ name }, ctx) => addItem(name, getPrincipal(ctx)!).then(show),
    )
    server.registerTool(
      'shopping_list_set_done',
      {
        description: 'Say whether something was bought.',
        inputSchema: z.object({ id, done: z.boolean() }),
      },
      (item) => {
        list.setDone(item.id, item.done)
        return show()
      },
    )
    server.registerTool(
      'shopping_list_remove',
      { description: 'Take something off the list.', inputSchema: z.object({ id }) },
      (item) => {
        list.remove(item.id)
        return show()
      },
    )
    registerEventsTools(server, bridge)
    return server
  })

  function answerMcp(request: Request, authInfo: AuthInfo | undefined): Promise<Response> {
    return mcpHandler.fetch(request, { authInfo })
  }

  return { addItem, answerMcp }
}
