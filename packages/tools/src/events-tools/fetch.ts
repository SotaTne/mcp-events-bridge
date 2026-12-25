import { FETCH_TOOL_NAME } from '../bridge/event-keeper-by-principal'
import type { FetchOperations } from '../bridge/types'
import { FETCH_TOOL_DESCRIPTION } from '../register-fetch-tool'
import { readOnlyAnnotations, type EventsToolDefinition } from './definition'

export function createFetchTool(bridge: FetchOperations): EventsToolDefinition {
  return {
    name: FETCH_TOOL_NAME,
    title: 'Fetch Stored Event',
    description: FETCH_TOOL_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The ID from the notification.' } },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: readOnlyAnnotations,
    async execute({ id }, authInfo) {
      const event = await bridge.fetch(id as string, authInfo)
      if (event === null) throw new Error('Event not found or expired.')
      return { ...event }
    },
  }
}
