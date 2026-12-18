import type { Bridge } from '@mcp-events-bridge/core'
import type { McpServer } from '@modelcontextprotocol/server'
import { registerEventsFetchTool } from './events-fetch'

export function registerTools(server: Pick<McpServer, 'registerTool'>, bridge: Bridge): void {
  registerEventsFetchTool(server, bridge)
}
