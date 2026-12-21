import type {
  ListEventsRequestParams,
  ListEventsResult,
  PollEventsRequestParams,
  PollEventsResult,
  SubscribeEventsResult,
  UnsubscribeEventsResult,
} from '@modelcontextprotocol/core/ext/events'
import { check } from './check'
import { withConnection, type Connection, type Session } from './connection'
import { FetchConnection } from './fetch-connection'
import { poll } from './poll'
import { push } from './push'
import { subscribeWebhook, unsubscribeWebhook } from './webhook/subscription'
import type {
  ConnectionCheck,
  EventPipe,
  PipeOptions,
  PushParams,
  PushSubscription,
  WebhookOptions,
  WebhookParams,
  WebhookTarget,
} from './event-pipe'

export function createEventPipe({ fetch, onError }: PipeOptions): EventPipe {
  return new Pipe(() => new FetchConnection(fetch, onError), onError)
}

// Routes each call to its operation on a connection of its own.
class Pipe implements EventPipe {
  readonly #open: () => Connection
  readonly #onError: PipeOptions['onError']

  constructor(open: () => Connection, onError: PipeOptions['onError']) {
    this.#open = open
    this.#onError = onError
  }

  check(): Promise<ConnectionCheck> {
    return this.#run(check)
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

  #run<T>(operation: (session: Session) => Promise<T>): Promise<T> {
    return withConnection(this.#open(), operation)
  }
}
