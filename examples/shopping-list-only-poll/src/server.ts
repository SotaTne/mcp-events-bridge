import { env } from 'cloudflare:workers'
import { createEventsBridge, registerEventsTools } from '@mcp-events-polyfill/tools'
import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { Hono } from 'hono'
import { z } from 'zod/v4'
import { createPage } from './page'
import { storage } from './storage'

export { Storage } from './storage'

// The names of the members, by their tokens.
const members = new Map<string, string>(Object.entries(JSON.parse(env.MEMBERS)))

// Who an agent acts for.
const principalOf = (authInfo?: AuthInfo) => authInfo?.clientId ?? null

// 1. Say which event you have. This is all that agents with MCP Events need, such as Claude Code.
const events = new EventsExtension({ getPrincipal: (ctx) => principalOf(ctx.http?.authInfo) })
events.registerEvent('item.added', {
  description: 'Somebody else added something to the shopping list.',
  payloadSchema: z.object({ name: z.string(), addedBy: z.string() }),
  // Push needs a server that keeps running.
  delivery: { push: false },
  // An agent asks what is new since the cursor. Here that is the ID of the last item it was told of,
  // so the answer comes from the list, even when the Worker rested in between.
  async check({ principal, maxEvents }, _, cursor) {
    const { lastId, items } = await storage().list()
    // Without a cursor, the agent starts from now.
    const added = items.filter(({ id }) => id > Number(cursor ?? lastId))
    const page = added.slice(0, maxEvents)
    return {
      events: page
        // Nobody is told of what they added themselves.
        .filter(({ addedBy }) => addedBy !== principal)
        .map(({ id, name, addedBy }) => ({ eventId: `item-${id}`, data: { name, addedBy } })),
      cursor: String(page.at(-1)?.id ?? lastId),
      hasMore: added.length > page.length,
    }
  },
})

// 2. Add the polyfill, for agents without MCP Events.
const bridge = createEventsBridge({
  modes: ['poll'],
  // It asks your own MCP server, on behalf of the agent.
  fetch: (request, authInfo) => mcp.fetch(request, { authInfo }),
})

// 3. Give both to your MCP server: the event as an extension, the polyfill as tools.
const mcp = createMcpHandler(() => {
  const server = new McpServer(
    { name: 'shopping-list', version: '1.0.0' },
    {
      extensions: [events],
      // Otherwise agents hold a connection open.
      capabilities: { tools: { listChanged: false } },
    },
  )
  server.registerTool(
    'shopping_list_show',
    { description: 'Show the shopping list.' },
    async () => {
      const { items } = await storage().list()
      return { content: [{ type: 'text', text: JSON.stringify(items) }] }
    },
  )
  server.registerTool(
    'shopping_list_add',
    { description: 'Add something to buy.', inputSchema: z.object({ name: z.string().min(1) }) },
    async ({ name }, ctx) => {
      await storage().add(name, principalOf(ctx.http?.authInfo)!)
      return { content: [{ type: 'text', text: `Added ${name}` }] }
    },
  )
  registerEventsTools(server, bridge)
  return server
})

// 4. Serve it.
const app = new Hono()
app.all('/mcp', async (c) => {
  const token = c.req.header('Authorization')?.replace('Bearer ', '') ?? ''
  const clientId = members.get(token)
  if (!clientId) return c.text('Unknown token', 401)
  return mcp.fetch(c.req.raw, { authInfo: { token, clientId, scopes: [] } })
})
app.route('/', createPage({ members }))

export default app
