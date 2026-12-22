import type { ListOperations } from '../bridge/types'
import { readOnly, type EventToolDefinition } from './definition'

export function listTool(bridge: ListOperations): EventToolDefinition {
  return {
    name: 'events_list',
    title: 'List Events',
    description:
      'List the event types available to you. inputSchema describes the arguments each one takes and payloadSchema the data it delivers.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: readOnly,
    execute: (_, authInfo) => bridge.list(authInfo),
  }
}
