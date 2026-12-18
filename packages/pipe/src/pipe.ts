import type { ListEventsRequestParams } from '@modelcontextprotocol/core/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { createConnections } from './connection'
import { createPolling } from './poll'
import { createSubscribe } from './subscription'

export function createEventPipe(events: EventsExtension, onError: (error: Error) => void) {
  const connections = createConnections(events, onError)
  const { list, poll } = createPolling(connections)
  return {
    check: (auth: AuthInfo) =>
      connections.once(auth, async ({ client, receiver }) => {
        const page = await list(receiver)
        return { protocolEra: client.getProtocolEra(), eventCount: page.events.length }
      }),
    list: (params: ListEventsRequestParams, auth: AuthInfo) =>
      connections.once(auth, (p) => list(p.receiver, params)),
    poll,
    subscribe: createSubscribe(connections, onError),
  }
}
