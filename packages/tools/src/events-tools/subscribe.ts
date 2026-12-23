import { FETCH_TOOL_NAME } from '../bridge/event-box'
import type { SubscribeOperations, SubscribeParams } from '../bridge/types'
import { changesSubscription, eventTarget, type EventToolDefinition } from './definition'

export function subscribeTool(bridge: SubscribeOperations): EventToolDefinition {
  return {
    name: 'events_subscribe',
    title: 'Subscribe to Events',
    description: `Be told when events of a type happen. Each notification carries an ID to read with ${FETCH_TOOL_NAME}. The subscription ends at refreshBefore, or has no set end if that is null. To keep it, subscribe again with the same name and arguments before then.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...eventTarget,
        cursor: {
          type: ['string', 'null'],
          description: 'Start from this position. Leave it out to start from now.',
        },
        maxAgeMs: {
          type: 'integer',
          minimum: 0,
          description: 'Skip events older than this many milliseconds.',
        },
      },
      required: ['name'],
      additionalProperties: false,
    },
    annotations: changesSubscription,
    execute: async (args, authInfo) => ({
      ...(await bridge.subscribe(args as unknown as SubscribeParams, authInfo)),
    }),
  }
}
