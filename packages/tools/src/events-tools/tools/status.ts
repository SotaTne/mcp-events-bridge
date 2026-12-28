import type { SubscribeOperations } from '../../bridge/types'
import { OVERLAP_NOTE, readOnlyAnnotations, type EventsToolDefinition } from '../definition'

export function createStatusTool(bridge: SubscribeOperations): EventsToolDefinition {
  return {
    name: 'events_status',
    title: 'Check Event Subscriptions',
    description: `List every subscription you have now, with how its events come and its refreshBefore. ${OVERLAP_NOTE} One that is missing has ended, for example because the server restarted. Subscribe again to get its events.`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: readOnlyAnnotations,
    async execute(_, authInfo) {
      return { ...(await bridge.status(authInfo)) }
    },
  }
}
