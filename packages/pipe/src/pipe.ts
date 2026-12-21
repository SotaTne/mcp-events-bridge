import type { ProtocolEra } from '@modelcontextprotocol/client'
import type { EventSubscription, SubscribeOptions } from '@modelcontextprotocol/client/ext/events'
import type {
  ListEventsRequestParams,
  ListEventsResult,
  PollEventsRequestParams,
  PollEventsResult,
} from '@modelcontextprotocol/core/ext/events'
import { createWebhookOperations, type WebhookOperations } from './webhook/subscription'
import { createConnections } from './connection'
import { createPoll } from './poll'
import { createPush } from './push'

interface PipeOptions {
  fetch: (request: Request) => Promise<Response>
  onError: (error: Error) => void
}

type PushSubscription = Pick<EventSubscription, 'cursor' | 'cancel' | typeof Symbol.asyncIterator>

export interface EventPipe extends WebhookOperations {
  check(): Promise<{ protocolEra: ProtocolEra | undefined; eventCount: number }>
  list(params: ListEventsRequestParams): Promise<ListEventsResult>
  poll(params: PollEventsRequestParams): Promise<PollEventsResult>
  push(params: Omit<SubscribeOptions, 'delivery'>, signal?: AbortSignal): Promise<PushSubscription>
  subscribe: EventPipe['push']
}

export function createEventPipe({ fetch, onError }: PipeOptions): EventPipe {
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
