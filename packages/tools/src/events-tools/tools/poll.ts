import type { PollOperations, PollParams } from '../../bridge/types'
import { UNTRUSTED_DATA_WARNING } from '../../untrusted-data'
import {
  PREFER_MCP_EVENTS_NOTE,
  eventTypeProperties,
  readOnlyAnnotations,
  defineTool,
  type EventsToolDefinition,
} from '../definition'

export function createPollTool(bridge: PollOperations): EventsToolDefinition {
  return defineTool<PollParams>({
    name: 'events_poll',
    title: 'Poll Events',
    description: `Get what happened since the last poll of an event type. ${PREFER_MCP_EVENTS_NOTE} The first poll starts from now, so it usually returns no events. Pass the returned cursor to the next poll with the same name and arguments. If hasMore is true, poll again at once. Otherwise wait nextPollMs. If truncated is true, some events were missed. ${UNTRUSTED_DATA_WARNING}`,
    inputSchema: {
      type: 'object',
      properties: {
        ...eventTypeProperties,
        cursor: {
          type: ['string', 'null'],
          description: 'The cursor the last poll returned. Leave it out to start from now.',
        },
        maxAgeMs: {
          type: 'integer',
          minimum: 0,
          description: 'Skip events older than this many milliseconds.',
        },
        maxEvents: {
          type: 'integer',
          minimum: 1,
          description: 'The most events to return at once.',
        },
      },
      required: ['name'],
      additionalProperties: false,
    },
    annotations: readOnlyAnnotations,
    execute: (args, authInfo) => bridge.poll(args, authInfo),
  })
}
