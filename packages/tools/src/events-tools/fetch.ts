import { FETCH_TOOL_NAME } from '../bridge/event-box'
import type { FetchOperations } from '../bridge/types'
import { EVENTS_FETCH_DESCRIPTION } from '../events-fetch'
import { readOnly, type EventToolDefinition } from './definition'

export function fetchTool(bridge: FetchOperations): EventToolDefinition {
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
    annotations: readOnly,
    async execute({ id }, authInfo) {
      const event = await bridge.fetch(id as string, authInfo)
      if (event === null) throw new Error('Event not found or expired.')
      return { ...event }
    },
  }
}
