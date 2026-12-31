import { READ_TOOL_NAME } from '../../bridge/event-inbox-by-principal'
import type { SubscribeOperations, SubscriptionTarget } from '../../bridge/types'
import {
  OVERLAP_NOTE,
  PREFER_MCP_EVENTS_NOTE,
  subscriptionAnnotations,
  subscriptionTargetSchema,
  defineTool,
  type EventsToolDefinition,
} from '../definition'
import { ownStatusOf } from '../own-status'

export function createSubscribeTool(bridge: SubscribeOperations): EventsToolDefinition {
  return defineTool<SubscriptionTarget>({
    name: 'events_subscribe',
    title: 'Subscribe to Events',
    description: `Be notified when events of a type happen, starting from now. ${PREFER_MCP_EVENTS_NOTE} Each notification carries an ID to read with ${READ_TOOL_NAME}. The answer lists every subscription you have now, and the current time as now. ${OVERLAP_NOTE} A subscription ends at its refreshBefore, or has no set end if that is null. A server restart can also end it, which events_status shows. To keep it, subscribe again with the same name and arguments before then. If refreshBefore stays the same, renew your credentials first.`,
    inputSchema: subscriptionTargetSchema,
    annotations: subscriptionAnnotations,
    async execute(target, authInfo, _meta) {
      await bridge.subscribe(target, authInfo, _meta)
      return ownStatusOf(bridge, authInfo, _meta)
    },
  })
}
