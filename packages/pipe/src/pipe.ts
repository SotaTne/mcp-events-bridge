import type { ProtocolEra } from '@modelcontextprotocol/client'
import type {
  ListEventsRequestParams,
  ListEventsResult,
  PollEventsRequestParams,
  PollEventsResult,
} from '@modelcontextprotocol/core/ext/events'
import { createWebhookOperations, type WebhookOperations } from './webhook/subscription'
import { createConnections } from './connection'
import { createPoll } from './poll'
import { createPush, type PushParams, type PushSubscription } from './push'

export interface PipeOptions {
  fetch: (request: Request) => Promise<Response>
  onError: (error: Error) => void
}

export interface ConnectionCheck {
  protocolEra: ProtocolEra | undefined
  /** Number of events on the first page. */
  eventCount: number
}

export interface EventPipe extends WebhookOperations {
  check(): Promise<ConnectionCheck>
  list(params: ListEventsRequestParams): Promise<ListEventsResult>
  poll(params: PollEventsRequestParams): Promise<PollEventsResult>
  push(params: PushParams, signal?: AbortSignal): Promise<PushSubscription>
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
