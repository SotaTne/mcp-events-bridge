import { fromJsonSchema, type McpServer } from '@modelcontextprotocol/server'
import type {
  AnyEventsBridge,
  PollOperations,
  ReadOperations,
  SubscribeOperations,
} from '../bridge/types'
import type { EventsToolDefinition } from './definition'
import { createListTool } from './tools/list'
import { createPollTool } from './tools/poll'
import { createReadTool } from './tools/read'
import { createStatusTool } from './tools/status'
import { createSubscribeTool } from './tools/subscribe'
import { createUnsubscribeTool } from './tools/unsubscribe'

/**
 * An agent that supports MCP Events sees these tools too, and would be told twice, or through a
 * connector that does not reach it.
 */
const PREFER_MCP_EVENTS_NOTE = 'If you can receive MCP Events without these tools, do that instead.'

/** The tools that let an agent use the bridge, as plain data. The bridge's modes decide which. */
export function createEventsToolDefinitions(bridge: AnyEventsBridge): EventsToolDefinition[] {
  const tools = [
    createListTool(bridge),
    ...(canPoll(bridge) ? [createPollTool(bridge)] : []),
    ...(canSubscribe(bridge)
      ? [
          createSubscribeTool(bridge),
          createStatusTool(bridge),
          createUnsubscribeTool(bridge),
          createReadTool(bridge),
        ]
      : []),
  ]
  return tools.map((tool) => ({
    ...tool,
    description: `${tool.description} ${PREFER_MCP_EVENTS_NOTE}`,
  }))
}

function canPoll(bridge: AnyEventsBridge): bridge is AnyEventsBridge & PollOperations {
  return bridge.poll !== undefined
}

function canSubscribe(
  bridge: AnyEventsBridge,
): bridge is AnyEventsBridge & SubscribeOperations & ReadOperations {
  return bridge.subscribe !== undefined
}

/** Registers those tools. Call it once per server instance. */
export function registerEventsTools(server: McpServer, bridge: AnyEventsBridge): void {
  for (const { name, inputSchema, execute, ...toolConfig } of createEventsToolDefinitions(bridge)) {
    server.registerTool(
      name,
      { ...toolConfig, inputSchema: fromJsonSchema<Record<string, unknown>>(inputSchema) },
      async (args, ctx) => {
        const result = await execute(args, ctx.http?.authInfo, ctx.mcpReq._meta)
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          structuredContent: result,
        }
      },
    )
  }
}
