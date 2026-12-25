import { FETCH_TOOL_NAME } from '../bridge/principal-event-keeper'
import type { FetchOperations } from '../bridge/types'
import { EVENTS_FETCH_DESCRIPTION } from '../register-fetch-tool'
import { readOnlyAnnotations, type EventToolDefinition } from './definition'

export function createFetchTool(bridge: FetchOperations): EventToolDefinition {
  return {
    name: FETCH_TOOL_NAME,
    title: 'Fetch Stored Event',
    description: EVENTS_FETCH_DESCRIPTION,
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
