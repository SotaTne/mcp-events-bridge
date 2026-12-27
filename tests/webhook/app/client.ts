import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import type { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { createEventPipe } from '@mcp-events-polyfill/pipe'

export function createPipeFactory(events: EventsExtension) {
  const mcpHandler = createMcpHandler(
    () => new McpServer({ name: 'test', version: '1' }, { extensions: [events] }),
  )
  return (authInfo: AuthInfo) =>
    createEventPipe({
      fetch: (request) => mcpHandler.fetch(request, { authInfo }),
      onError: console.error,
    })
}
