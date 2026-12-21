import type { ListEventsRequestParams } from '@modelcontextprotocol/core/ext/events'
import { createWebhookOperations } from './webhook/subscription'
import { createConnections } from './connection'
import { createPoll } from './poll'
import { createPush } from './push'

interface PipeOptions {
  fetch: (request: Request) => Promise<Response>
  onError: (error: Error) => void
}

export function createEventPipe({ fetch, onError }: PipeOptions) {
  const connections = createConnections(fetch, onError)
  const push = createPush(connections.open, onError)
  return {
    check: () =>
      connections.once(async ({ client, receiver }) => {
        const page = await receiver.list()
        return { protocolEra: client.getProtocolEra(), eventCount: page.events.length }
      }),
    list: (params: ListEventsRequestParams) =>
      connections.once(({ receiver }) => receiver.list(params)),
    poll: createPoll(connections.once),
    push,
    subscribe: push,
    ...createWebhookOperations(connections.once),
  }
}
