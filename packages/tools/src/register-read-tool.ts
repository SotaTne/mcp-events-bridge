import type { EventKeeper } from '@mcp-events-polyfill/core'
import { fromJsonSchema, type McpServer } from '@modelcontextprotocol/server'
import { UNTRUSTED_DATA_WARNING } from './untrusted-data'

export const READ_TOOL_DESCRIPTION = `Read a stored event by its reference ID. ${UNTRUSTED_DATA_WARNING}`

export function registerReadTool(server: McpServer, keeper: EventKeeper): void {
  const inputSchema = fromJsonSchema<{ id: string }>({
    type: 'object',
    properties: {
      id: { type: 'string' },
    },
    required: ['id'],
    additionalProperties: false,
  })

  server.registerTool(
    keeper.toolName,
    {
      title: 'Read Stored Event',
      description: READ_TOOL_DESCRIPTION,
      inputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      const event = await keeper.read(id)
      if (event === null) {
        return {
          isError: true,
          content: [{ type: 'text', text: 'Event not found or expired.' }],
        }
      }

      return {
        content: [{ type: 'text', text: JSON.stringify(event) }],
        structuredContent: event as unknown as Record<string, unknown>,
      }
    },
  )
}
