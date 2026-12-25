import { fromJsonSchema, type McpServer } from '@modelcontextprotocol/server'
import type { EventsBridge } from '../bridge/types'
import type { EventsToolDefinition } from './definition'
import { createListTool } from './list'
import { createPollTool } from './poll'

/** The tools that let an agent use the bridge, as plain data. */
export function createEventsToolDefinitions(bridge: EventsBridge<'poll'>): EventsToolDefinition[] {
  return [createListTool(bridge), createPollTool(bridge)]
}

/** Registers those tools. Call it once per server instance. */
export function registerEventsTools(server: McpServer, bridge: EventsBridge<'poll'>): void {
  for (const { name, inputSchema, execute, ...toolConfig } of createEventsToolDefinitions(bridge)) {
    server.registerTool(
      name,
      { ...toolConfig, inputSchema: fromJsonSchema<Record<string, unknown>>(inputSchema) },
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
