import { env, waitUntil } from 'cloudflare:workers'
import { createEventsBridge, registerEventsTools } from '@mcp-events-polyfill/tools'
import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import { EventsExtension, type WebhookSender } from '@modelcontextprotocol/server/ext/events'
import { Hono } from 'hono'
import { z } from 'zod/v4'
import { createPage } from './page'
import { eventStore, pairings, storage, webhookStore } from './storage'

export { Storage } from './storage'

// The names of the members, by their tokens.
const members: Record<string, string> = JSON.parse(env.MEMBERS)

// Who an agent acts for. The events and the polyfill have to agree on it.
const principalOf = (authInfo?: AuthInfo) => authInfo?.clientId ?? null

// 1. Add the polyfill, for agents without MCP Events, such as Muse.
const bridge = createEventsBridge({
  modes: ['poll', 'webhook'],
  // It subscribes to your own MCP server, on behalf of the agent.
  fetch: (request, authInfo) => mcp.fetch(request, { authInfo }),
  principalOf,
  destinationOf: () => undefined,
  // How to send a message to the agent of this member.
  createConnector({ principal }) {
    if (!pairings[principal]) {
      throw new Error('There is no way to notify you. Use events_poll instead.')
    }
    return { sendMessage: (message) => storage().sendToMuse({ principal, ...message }) }
  },
  store: eventStore,
  webhookStore,
  webhookMasterSecret: env.WEBHOOK_MASTER_SECRET,
})

// 2. Say which event you have. This is all that agents with MCP Events need, such as Claude Code.
const sendWebhook: WebhookSender = async ({ url, headers, body }) => {
  const signal = AbortSignal.timeout(10_000)
  const response = await fetch(url, { method: 'POST', headers, body, signal, redirect: 'manual' })
  return { status: response.status, body: await response.text() }
}
const events = new EventsExtension({
  getPrincipal: (ctx) => principalOf(ctx.http?.authInfo),
  webhookStore,
  webhookSender: bridge.createWebhookSender({ passthrough: sendWebhook }),
  webhookTtlMs: 30 * 24 * 60 * 60 * 1000,
  webhookRetryDelaysMs: [1000, 5000],
})
const itemAdded = events.registerEvent('item.added', {
  description: 'Somebody else added something to the shopping list.',
  payloadSchema: z.object({ name: z.string(), addedBy: z.string() }),
  emitOnly: true,
  // Workers forget what they sent, so nothing is sent again from an earlier point.
  replay: false,
  // Push needs a server that keeps running.
  delivery: { push: false },
  // Nobody is told of what they added themselves.
  match: ({ principal }, { data }) => data.addedBy !== principal,
})

// Emit the event when it happens. Workers go on for about 30 seconds after they answered.
async function addItem(name: string, addedBy: string) {
  await storage().add(name, addedBy)
  await itemAdded.emit({ data: { name, addedBy } })
  waitUntil(events.settled({ signal: AbortSignal.timeout(25_000) }).catch(console.error))
}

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
      await addItem(name, principalOf(ctx.http?.authInfo)!)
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
  const clientId = members[token]
  if (!clientId) return c.text('Unknown token', 401)
  return mcp.fetch(c.req.raw, { authInfo: { token, clientId, scopes: [] } })
})
app.route('/', createPage({ members, addItem }))

export default {
  fetch: app.fetch,
  // The tokens of a Muse pairing last about 4 hours.
  scheduled: () => storage().refreshPairings(),
} satisfies ExportedHandler
