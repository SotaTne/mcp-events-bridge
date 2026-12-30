import type { SubscribeOperations } from '../../bridge/types'
import {
  OVERLAP_NOTE,
  readOnlyAnnotations,
  defineTool,
  type EventsToolDefinition,
} from '../definition'
import { ownStatusOf } from '../own-status'

export function createStatusTool(bridge: SubscribeOperations): EventsToolDefinition {
  return defineTool<object>({
    name: 'events_status',
    title: 'Check Event Subscriptions',
    description: `List every subscription you have now, with how its events come, when you first made it (createdAt) and its refreshBefore. Compare the times with now, which is the current time. ${OVERLAP_NOTE} One you had may be gone, for example because the server restarted. Subscribe again only if you still need it.`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: readOnlyAnnotations,
    async execute(_, authInfo, _meta) {
      return ownStatusOf(bridge, authInfo, _meta)
    },
  })
}
