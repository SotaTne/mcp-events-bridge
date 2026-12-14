import {
  createBridge as createCoreBridge,
  type Bridge,
  type BridgeOptions,
} from '@mcp-events-bridge/core'
import { registerTools } from '@mcp-events-bridge/tools'
import type { McpServer } from '@modelcontextprotocol/server'

export interface McpBridge extends Bridge {
  registerTools(server: McpServer): void
}

export function createBridge(options?: BridgeOptions): McpBridge {
  const core = createCoreBridge(options)

  return {
    get toolName() {
      return core.toolName
    },
    publish(event) {
      return core.publish(event)
    },
    fetch(id) {
      return core.fetch(id)
    },
    registerTools(server: McpServer) {
      registerTools(server, core)
    },
  }
}
