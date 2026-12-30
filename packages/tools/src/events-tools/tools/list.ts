import type { ListOperations } from '../../bridge/types'
import { readOnlyAnnotations, defineTool, type EventsToolDefinition } from '../definition'

export function createListTool(bridge: ListOperations): EventsToolDefinition {
  return defineTool<object>({
    name: 'events_list',
    title: 'List Events',
    description:
      'List the event types available to you. inputSchema describes the arguments each one takes and payloadSchema the data it delivers.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: readOnlyAnnotations,
    execute: (_, authInfo) => bridge.list(authInfo),
  })
}
