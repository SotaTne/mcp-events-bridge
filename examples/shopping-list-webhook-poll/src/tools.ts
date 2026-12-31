import type { McpServer, ServerContext } from '@modelcontextprotocol/server'
import { z } from 'zod/v4'
import { household } from './household'

type AddItem = (name: string, ctx: ServerContext) => Promise<void>

export function registerListTools(server: McpServer, addItem: AddItem): void {
  const id = z.number()
  const show = async () => {
    const text = JSON.stringify((await household().list()).items)
    return { content: [{ type: 'text' as const, text }] }
  }
  server.registerTool('shopping_list_show', { description: 'Show the shopping list.' }, show)
  server.registerTool(
    'shopping_list_add',
    {
      description: 'Add something to buy. The others are told.',
      inputSchema: z.object({ name: z.string().min(1) }),
    },
    async ({ name }, ctx) => addItem(name, ctx).then(show),
  )
  server.registerTool(
    'shopping_list_set_done',
    {
      description: 'Say whether something was bought.',
      inputSchema: z.object({ id, done: z.boolean() }),
    },
    async (item) => household().setDone(item.id, item.done).then(show),
  )
  server.registerTool(
    'shopping_list_remove',
    { description: 'Take something off the list.', inputSchema: z.object({ id }) },
    async (item) => household().remove(item.id).then(show),
  )
}
