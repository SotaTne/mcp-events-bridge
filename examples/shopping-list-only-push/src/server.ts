import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import {
  createMuseConnector,
  refreshMusePairing,
  type MusePairing,
} from '@mcp-events-polyfill/muse-connector'
import { createEventsBridge, registerEventsTools } from '@mcp-events-polyfill/tools'
import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { Hono } from 'hono'
import { open } from 'lowdb'
import pRetry from 'p-retry'
import { z } from 'zod/v4'
import { createPage, type Item } from './page'

// The names of the members, by their tokens.
const members = new Map<string, string>(Object.entries(JSON.parse(process.env.MEMBERS!)))

// Who an agent acts for. The events and the polyfill have to agree on it.
const principalOf = (authInfo?: AuthInfo) => authInfo?.clientId ?? null

const list = open('list.jsonl', { lastId: 0, items: [] as Item[] })

// 1. Say which event you have. This is all that agents with MCP Events need, such as Claude Code.
const events = new EventsExtension({ getPrincipal: (ctx) => principalOf(ctx.http?.authInfo) })
const itemAdded = events.registerEvent('item.added', {
  description: 'Somebody else added something to the shopping list.',
  payloadSchema: z.object({ name: z.string(), addedBy: z.string() }),
  emitOnly: true,
  delivery: { poll: false },
  // Nobody is told of what they added themselves.
  match: ({ principal }, { data }) => data.addedBy !== principal,
})

// Emit the event when it happens.
async function addItem(name: string, addedBy: string) {
  list.update((draft) => draft.items.push({ id: ++draft.lastId, name, addedBy, done: false }))
  await itemAdded.emit({ data: { name, addedBy } })
}

// 2. Add the polyfill, for agents without MCP Events, such as Muse.
const pairings = open<Record<string, MusePairing>>('muse.jsonl', {})
const bridge = createEventsBridge({
  modes: ['push'],
  // It subscribes to your own MCP server, on behalf of the agent.
  fetch: (request, authInfo) => mcp.fetch(request, { authInfo }),
  principalOf,
  destinationOf: () => undefined,
  // How to send a message to the agent of this member.
  createConnector({ principal }) {
    if (!pairings.data[principal]) {
      // The agent reads this. It cannot fix it, but may have MCP Events of its own.
      throw new Error(
        'This server cannot message you. The owner of the server has to connect your Muse to it. ' +
          'If you support MCP Events yourself, subscribe with that instead of this tool.',
      )
    }
    return {
      sendMessage: (message) =>
        // Muse may be asleep, and takes a while to wake up.
        pRetry(() => createMuseConnector(pairings.data[principal]!).sendMessage(message), {
          retries: 5,
          minTimeout: 30_000,
          factor: 1,
          onFailedAttempt: ({ error }) => console.error(error),
        }),
    }
  },
})

// The tokens of a pairing last about 4 hours.
function refreshPairings() {
  for (const [member, pairing] of Object.entries(pairings.data)) {
    refreshMusePairing(pairing)
      .then((refreshed) => pairings.update((draft) => (draft[member] = refreshed)))
      .catch(console.error)
  }
}
refreshPairings()
setInterval(refreshPairings, 3 * 60 * 60 * 1000)

// 3. Give both to your MCP server: the event as an extension, the polyfill as tools.
const mcp = createMcpHandler(() => {
  const server = new McpServer(
    { name: 'shopping-list', version: '1.0.0' },
    { extensions: [events] },
  )
  server.registerTool('shopping_list_show', { description: 'Show the shopping list.' }, () => ({
    content: [{ type: 'text', text: JSON.stringify(list.data.items) }],
  }))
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
app.use('/style.css', serveStatic({ root: 'public' }))
app.route('/', createPage({ members, list, addItem }))

const port = Number(process.env.PORT ?? 8787)
serve({ fetch: app.fetch, hostname: '127.0.0.1', port })
console.log(`Shopping list on http://localhost:${port}`)
