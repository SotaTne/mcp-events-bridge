import type { SubscribeOperations, SubscriptionTarget } from '../bridge/types'
import { changesSubscription, eventTarget, type EventToolDefinition } from './definition'

export function unsubscribeTool(bridge: SubscribeOperations): EventToolDefinition {
  return {
    name: 'events_unsubscribe',
    title: 'Unsubscribe from Events',
    description: 'End a subscription made with the same name and arguments.',
    inputSchema: {
      type: 'object',
      properties: eventTarget,
      required: ['name'],
      additionalProperties: false,
    },
    annotations: changesSubscription,
    async execute(args, authInfo) {
      const target = args as unknown as SubscriptionTarget
      await bridge.unsubscribe(target, authInfo)
      return { name: target.name, status: 'inactive' }
    },
  }
}
