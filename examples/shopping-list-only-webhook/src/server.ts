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
const members = new Map<string, string>(Object.entries(JSON.parse(env.MEMBERS)))

// Who an agent acts for. The events and the polyfill have to agree on it.
const principalOf = (authInfo?: AuthInfo) => authInfo?.clientId ?? null

// 1. Say which event you have. This is all that agents with MCP Events need, such as dots.
const sendWebhook: WebhookSender = async ({ url, headers, body }) => {
  const signal = AbortSignal.timeout(10_000)
  const response = await fetch(url, { method: 'POST', headers, body, signal, redirect: 'manual' })
  return { status: response.status, body: await response.text() }
}
const events = new EventsExtension({
  getPrincipal: (ctx) => principalOf(ctx.http?.authInfo),
  webhookStore,
  // Without the polyfill, this is just `sendWebhook`. With it, the polyfill takes its own webhooks.
  webhookSender: (webhook) => bridge.createWebhookSender({ passthrough: sendWebhook })(webhook),
  webhookTtlMs: 30 * 24 * 60 * 60 * 1000,
  webhookRetryDelaysMs: [1000, 5000],
})
const itemAdded = events.registerEvent('item.added', {
  description: 'Somebody else added something to the shopping list.',
  payloadSchema: z.object({ name: z.string(), addedBy: z.string() }),
  emitOnly: true,
  // Workers forget what they sent when they rest. So there is nothing to send again, and poll
  // would miss events. Push needs a server that keeps running.
  replay: false,
  delivery: { poll: false, push: false },
  // Nobody is told of what they added themselves.
  match: ({ principal }, { data }) => data.addedBy !== principal,
})

// Emit the event when it happens. Workers go on for about 30 seconds after they answered.
async function addItem(name: string, addedBy: string) {
  await storage().add(name, addedBy)
  await itemAdded.emit({ data: { name, addedBy } })
  waitUntil(events.settled({ signal: AbortSignal.timeout(25_000) }).catch(console.error))
}

// 2. Add the polyfill, for agents without MCP Events, such as Muse.
const bridge = createEventsBridge({
  modes: ['webhook'],
  // It subscribes to your own MCP server, on behalf of the agent.
  fetch: (request, authInfo) => mcp.fetch(request, { authInfo }),
  principalOf,
  destinationOf: () => undefined,
  // How to send a message to the agent of this member.
  createConnector({ principal }) {
    if (!pairings[principal]) {
      // The agent reads this. It cannot fix it, but may have MCP Events of its own.
      throw new Error(
        'This server cannot message you. The owner of the server has to connect your Muse to it. ' +
          'If you support MCP Events yourself, subscribe with that instead of this tool.',
      )
    }
    return { sendMessage: (message) => storage().sendToMuse({ principal, ...message }) }
  },
  store: eventStore,
  webhookStore,
  webhookMasterSecret: env.WEBHOOK_MASTER_SECRET,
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
  const clientId = members.get(token)
  if (!clientId) return c.text('Unknown token', 401)
  return mcp.fetch(c.req.raw, { authInfo: { token, clientId, scopes: [] } })
})
app.route('/', createPage({ members, addItem }))

export default {
  fetch: app.fetch,
  // The tokens of a Muse pairing last about 4 hours.
  scheduled: () => storage().refreshPairings(),
} satisfies ExportedHandler
