import { createFetchSubscription } from './fetch'
import type { ListEventsRequestParams } from '@modelcontextprotocol/core/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { createConnections } from './connection'
import { createPoll } from './poll'
import { createSubscribe } from './subscription'

export function createEventPipe(events: EventsExtension, onError: (error: Error) => void) {
  const connections = createConnections(events, onError)
  const subscribe = createSubscribe(connections, onError)
  return {
    check: (auth: AuthInfo) =>
      connections.once(auth, async ({ client, receiver }) => {
        const page = await receiver.list()
        return { protocolEra: client.getProtocolEra(), eventCount: page.events.length }
      }),
    list: (params: ListEventsRequestParams, auth: AuthInfo) =>
      connections.once(auth, ({ receiver }) => receiver.list(params)),
    poll: createPoll(connections),
    subscribe,
    subscribeForFetch: createFetchSubscription(subscribe, onError),
  }
}
