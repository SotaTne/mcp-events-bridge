import { createEventPipe } from '@mcp-events-polyfill/pipe'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { z } from 'zod/v4'

export function createItemServer(onUnsubscribe?: () => void) {
  const events = new EventsExtension({
    getPrincipal(ctx) {
      const user = ctx.http?.authInfo?.extra?.user
      return typeof user === 'string' ? user : null
    },
  })
  const target = { name: 'item.created' }
  const source = events.registerEvent(target.name, {
    emitOnly: true,
    replay: false,
    onUnsubscribe,
    payloadSchema: z.object({ user: z.string(), seq: z.number().int().min(0).max(255) }),
    match: (ctx, event) => ctx.principal === event.data.user,
  })
  const mcpHandler = createMcpHandler(
    () => new McpServer({ name: 'test', version: '1' }, { extensions: [events] }),
  )
  return {
    createPipe(user: string) {
      const authInfo = { clientId: 'muse', token: 'test', scopes: [], extra: { user } }
      return createEventPipe({
        fetch: (request) => mcpHandler.fetch(request, { authInfo }),
        onError: console.error,
      })
    },
    target,
    async emit(seq: number, user: string) {
      await source.emit({ data: { seq, user } })
      await events.settled()
    },
  }
}
