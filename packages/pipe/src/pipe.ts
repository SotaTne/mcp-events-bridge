import type { ProtocolEra } from '@modelcontextprotocol/client'
import type {
  ListEventsRequestParams,
  ListEventsResult,
  PollEventsRequestParams,
  PollEventsResult,
  SubscribeEventsResult,
  UnsubscribeEventsResult,
} from '@modelcontextprotocol/core/ext/events'
import { FetchConnection, type Session } from './connection'
import { poll } from './poll'
import { push, type PushParams, type PushSubscription } from './push'
import {
  subscribeWebhook,
  unsubscribeWebhook,
  type WebhookOperations,
  type WebhookOptions,
  type WebhookParams,
  type WebhookTarget,
} from './webhook/subscription'

export interface PipeOptions {
  fetch: (request: Request) => Promise<Response>
  onError: (error: Error) => void
}

export interface ConnectionCheck {
  protocolEra: ProtocolEra | undefined
  /** Number of visible event descriptors across all pages. */
  eventCount: number
}

export interface EventPipe extends WebhookOperations {
  check(): Promise<ConnectionCheck>
  list(params: ListEventsRequestParams): Promise<ListEventsResult>
  poll(params: PollEventsRequestParams): Promise<PollEventsResult>
  push(params: PushParams, signal?: AbortSignal): Promise<PushSubscription>
}

export function createEventPipe(options: PipeOptions): EventPipe {
  return new Pipe(options)
}

// Every call opens its own connection through the caller's fetch.
class Pipe implements EventPipe {
  readonly #fetch: PipeOptions['fetch']
  readonly #onError: PipeOptions['onError']

  constructor({ fetch, onError }: PipeOptions) {
    this.#fetch = fetch
    this.#onError = onError
  }

  check(): Promise<ConnectionCheck> {
    return this.#run(async ({ client, receiver }) => {
      const { events } = await receiver.list()
      return { protocolEra: client.getProtocolEra(), eventCount: events.length }
    })
  }

  list(params: ListEventsRequestParams): Promise<ListEventsResult> {
    return this.#run(({ receiver }) => receiver.list(params))
  }

  poll(params: PollEventsRequestParams): Promise<PollEventsResult> {
    return this.#run((session) => poll(session, params))
  }

  async push(params: PushParams, signal?: AbortSignal): Promise<PushSubscription> {
    // Reject, not throw, and before any connection exists.
    signal?.throwIfAborted()
    return push(this.#open(), params, { signal, onError: this.#onError })
  }

  webhook(params: WebhookParams, options: WebhookOptions): Promise<SubscribeEventsResult> {
    return this.#run((session) => subscribeWebhook(session, params, options))
  }

  unsubscribeWebhook(target: WebhookTarget, url: string): Promise<UnsubscribeEventsResult> {
    return this.#run((session) => unsubscribeWebhook(session, target, url))
  }

  #open(): FetchConnection {
    return new FetchConnection(this.#fetch, this.#onError)
  }

  #run<T>(operation: (session: Session) => Promise<T>): Promise<T> {
    return this.#open().run(operation)
  }
}
