import type { McpServer } from '@modelcontextprotocol/server'
import type { EventsBridge } from './bridge'
import { defineEventsTools } from './definitions'

export function registerEventsTools(server: Pick<McpServer, 'registerTool'>, bridge: EventsBridge) {
  return defineEventsTools(bridge, server.registerTool.bind(server))
}
