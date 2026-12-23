import { fromJsonSchema, type McpServer } from '@modelcontextprotocol/server'
import type {
  AnyEventsBridge,
  FetchOperations,
  PollOperations,
  SubscribeOperations,
} from '../bridge/types'
import type { EventToolDefinition } from './definition'
import { fetchTool } from './fetch'
import { listTool } from './list'
import { pollTool } from './poll'
import { subscribeTool } from './subscribe'
import { unsubscribeTool } from './unsubscribe'

/** The tools that let an agent use the bridge, as plain data. The bridge's modes decide which. */
export function createEventToolDefinitions(bridge: AnyEventsBridge): EventToolDefinition[] {
  return [
    listTool(bridge),
    ...(canPoll(bridge) ? [pollTool(bridge)] : []),
    ...(canSubscribe(bridge)
      ? [subscribeTool(bridge), unsubscribeTool(bridge), fetchTool(bridge)]
      : []),
  ]
}

function canPoll(bridge: AnyEventsBridge): bridge is AnyEventsBridge & PollOperations {
  return bridge.poll !== undefined
}

function canSubscribe(
  bridge: AnyEventsBridge,
): bridge is AnyEventsBridge & SubscribeOperations & FetchOperations {
  return bridge.subscribe !== undefined
}

/** Registers those tools. Call it once per server instance. */
export function registerEventsTools(server: McpServer, bridge: AnyEventsBridge): void {
  for (const { name, inputSchema, execute, ...info } of createEventToolDefinitions(bridge)) {
    server.registerTool(
      name,
      { ...info, inputSchema: fromJsonSchema<Record<string, unknown>>(inputSchema) },
      async (args, ctx) => {
        const result = await execute(args, ctx.http?.authInfo)
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          structuredContent: result,
        }
      },
    )
  }
}
