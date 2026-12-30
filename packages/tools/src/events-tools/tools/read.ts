import { READ_TOOL_NAME } from '../../bridge/event-keeper-by-principal'
import type { ReadOperations } from '../../bridge/types'
import { READ_TOOL_DESCRIPTION } from '../../register-read-tool'
import { readOnlyAnnotations, defineTool, type EventsToolDefinition } from '../definition'

export function createReadTool(bridge: ReadOperations): EventsToolDefinition {
  return defineTool<{ id: string }>({
    name: READ_TOOL_NAME,
    title: 'Read Stored Event',
    description: READ_TOOL_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The ID from the notification.' } },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: readOnlyAnnotations,
    async execute({ id }, authInfo) {
      const event = await bridge.read(id, authInfo)
      if (event === null) throw new Error('Event not found or expired.')
      return { ...event }
    },
  })
}
