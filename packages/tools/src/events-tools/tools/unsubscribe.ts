import type { SubscribeOperations, SubscriptionTarget } from '../../bridge/types'
import {
  subscriptionAnnotations,
  subscriptionTargetSchema,
  type EventsToolDefinition,
} from '../definition'

export function createUnsubscribeTool(bridge: SubscribeOperations): EventsToolDefinition {
  return {
    name: 'events_unsubscribe',
    title: 'Unsubscribe from Events',
    description:
      'Stop the notifications of a subscription. Pass the same name and arguments you subscribed with. Events you were already notified of can still be read.',
    inputSchema: subscriptionTargetSchema,
    annotations: subscriptionAnnotations,
    async execute(args, authInfo, _meta) {
      const { name, arguments: eventArguments } = args as unknown as SubscriptionTarget
      // Nothing else, or an agent could end a subscription of the principal's other agents.
      await bridge.unsubscribe({ name, arguments: eventArguments }, authInfo, _meta)
      return { name, status: 'unsubscribed' }
    },
  }
}
