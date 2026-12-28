import type { SubscribeOperations } from '../../bridge/types'
import { readOnlyAnnotations, type EventsToolDefinition } from '../definition'

export function createStatusTool(bridge: SubscribeOperations): EventsToolDefinition {
  return {
    name: 'events_status',
    title: 'Check Event Subscriptions',
    description:
      'List the subscriptions you have now, with the refreshBefore of each. One that is missing has ended, for example because the server restarted. Subscribe again to get its events.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: readOnlyAnnotations,
    async execute(_, authInfo) {
      return { ...(await bridge.status(authInfo)) }
    },
  }
}
