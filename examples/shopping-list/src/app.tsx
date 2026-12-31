import { zValidator } from '@hono/zod-validator'
import { registerEventsTools } from '@mcp-events-polyfill/tools'
import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import { Hono } from 'hono'
import { basicAuth } from 'hono/basic-auth'
import { csrf } from 'hono/csrf'
import { z } from 'zod/v4'
import { createEvents, memberOf } from './events'
import { createList } from './list'
import { Page } from './page'

type Options = Omit<Parameters<typeof createEvents>[0], 'list' | 'fetch'> & {
  /** Names by token. */
  members: Map<string, string>
}

const newItem = z.object({ name: z.string().min(1) })
const oldItem = z.object({ id: z.number() })

/** The page for people, and the MCP server for their agents. */
export function createApp({ members, ...options }: Options) {
  const list = createList(options.storage)
  const events = createEvents({ ...options, list, fetch: answerMcp })

  async function add(name: string, member: string): Promise<void> {
    await events.tellAdded(await list.add(name, member))
  }

  const mcpHandler = createMcpHandler(({ requestInfo }) => {
    const server = new McpServer(
      { name: 'shopping-list', version: '1.0.0' },
      {
        extensions: [events.extensionFor(requestInfo?.headers.get('Mcp-Method'))],
        // Otherwise agents hold a connection open, and the server never rests.
        capabilities: { tools: { listChanged: false } },
      },
    )
    const show = async () => {
      const text = JSON.stringify(await list.read())
      return { content: [{ type: 'text' as const, text }] }
    }
    server.registerTool('shopping_list_show', { description: 'Show the shopping list.' }, show)
    server.registerTool(
      'shopping_list_add',
      { description: 'Add something to buy. The others are told.', inputSchema: newItem },
      async ({ name }, ctx) => add(name, memberOf(ctx.http?.authInfo)!).then(show),
    )
    server.registerTool(
      'shopping_list_set_done',
      {
        description: 'Say whether something was bought.',
        inputSchema: oldItem.extend({ done: z.boolean() }),
      },
      async ({ id, done }) => list.setDone(id, done).then(show),
    )
    server.registerTool(
      'shopping_list_remove',
      { description: 'Take something off the list.', inputSchema: oldItem },
      async ({ id }) => list.remove(id).then(show),
    )
    registerEventsTools(server, events.bridge)
    return server
  })

  function answerMcp(request: Request, authInfo: AuthInfo | undefined): Promise<Response> {
    return mcpHandler.fetch(request, { authInfo })
  }

  const app = new Hono<{ Variables: { member: string } }>()

  app.all('/mcp', async (c) => {
    const token = c.req.header('Authorization')?.replace(/^Bearer /, '') ?? ''
    const member = members.get(token)
    if (!member) return c.text('Unknown token', 401)
    return answerMcp(c.req.raw, { token, clientId: member, scopes: [] })
  })

  // The browser asks for the name and the token.
  app.use(
    csrf(),
    basicAuth({
      verifyUser: (name, token) => members.get(token) === name,
      onAuthSuccess: (c, name) => c.set('member', name),
    }),
  )
  app.get('/', async (c) => c.html(<Page items={await list.read()} />))
  app.post('/items', zValidator('form', newItem), async (c) => {
    await add(c.req.valid('form').name, c.var.member)
    return c.redirect('/', 303)
  })
  app.post('/items/:id/:action{done|undone|remove}', async (c) => {
    const { id, action } = c.req.param()
    if (action === 'remove') await list.remove(Number(id))
    else await list.setDone(Number(id), action === 'done')
    return c.redirect('/', 303)
  })
  return app
}
