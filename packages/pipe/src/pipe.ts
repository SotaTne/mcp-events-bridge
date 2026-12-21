import type { ListEventsRequestParams } from '@modelcontextprotocol/core/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { createWebhookOperations } from './webhook/subscription'
import { createConnections } from './connection'
import { createPoll } from './poll'
import { createSubscribe } from './subscription'

interface PipeOptions {
  events: EventsExtension
  onError: (error: Error) => void
}

export function createEventPipe(options: PipeOptions): ReturnType<typeof assemble>
export function createEventPipe(
  events: EventsExtension,
  onError: PipeOptions['onError'],
): ReturnType<typeof assemble>
export function createEventPipe(
  ...args: [options: PipeOptions] | [events: EventsExtension, onError: PipeOptions['onError']]
) {
  return assemble(args.length === 1 ? args[0] : { events: args[0], onError: args[1] })
}

function assemble({ events, onError }: PipeOptions) {
  const connections = createConnections(events, onError)
  const push = createSubscribe(connections, onError)
  return {
    check: (auth: AuthInfo) =>
      connections.once(auth, async ({ client, receiver }) => {
        const page = await receiver.list()
        return { protocolEra: client.getProtocolEra(), eventCount: page.events.length }
      }),
    list: (params: ListEventsRequestParams, auth: AuthInfo) =>
      connections.once(auth, ({ receiver }) => receiver.list(params)),
    poll: createPoll(connections),
    push,
    subscribe: push,
    ...createWebhookOperations(connections),
  }
}
