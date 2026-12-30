import type { SubscribeOperations, SubscriptionTarget } from '../../bridge/types'
import {
  subscriptionAnnotations,
  subscriptionTargetSchema,
  defineTool,
  type EventsToolDefinition,
} from '../definition'

export function createUnsubscribeTool(bridge: SubscribeOperations): EventsToolDefinition {
  return defineTool<SubscriptionTarget>({
    name: 'events_unsubscribe',
    title: 'Unsubscribe from Events',
    description:
      'Stop the notifications of a subscription. Pass the same name and arguments you subscribed with. Events you were already notified of can still be read.',
    inputSchema: subscriptionTargetSchema,
    annotations: subscriptionAnnotations,
    async execute(target, authInfo, _meta) {
      await bridge.unsubscribe(target, authInfo, _meta)
      return { name: target.name, status: 'unsubscribed' }
    },
  })
}
