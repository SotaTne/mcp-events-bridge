import type {
  ListEventsRequestParams,
  ListEventsResult,
  PollEventsRequestParams,
  PollEventsResult,
  SubscribeEventsResult,
  UnsubscribeEventsResult,
} from '@modelcontextprotocol/core/ext/events'
import { withConnection, type Connect, type Session } from './connection'
import { createFetchConnect } from './fetch-connection'
import { poll } from './poll'
import { push } from './push'
import { unsubscribeWebhook, webhook } from './webhook/subscription'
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
  return new Pipe(createFetchConnect(fetch, onError), onError)
}

// Decides how long each call's connection lives. One-shot calls connect, run and close.
// Push hands its connection to the stream, which closes it when the stream ends.
class Pipe implements EventPipe {
  readonly #connect: Connect
  readonly #onError: PipeOptions['onError']

  constructor(connect: Connect, onError: PipeOptions['onError']) {
    this.#connect = connect
    this.#onError = onError
  }

  check(): Promise<ConnectionCheck> {
    return this.#run(async ({ client, events }) => {
      const { events: descriptors } = await events.list()
      return { protocolEra: client.getProtocolEra(), eventCount: descriptors.length }
    })
  }

  list(params: ListEventsRequestParams): Promise<ListEventsResult> {
    return this.#run(({ events }) => events.list(params))
  }

  poll(params: PollEventsRequestParams): Promise<PollEventsResult> {
    return this.#run((session) => poll(session, params))
  }

  async push(params: PushParams, signal?: AbortSignal): Promise<PushSubscription> {
    const connection = await this.#connect(signal)
    return push(connection, params, { signal, onError: this.#onError })
  }

  webhook(params: WebhookParams, options: WebhookOptions): Promise<SubscribeEventsResult> {
    return this.#run((session) => webhook(session, params, options))
  }

  unsubscribeWebhook(target: WebhookTarget, url: string): Promise<UnsubscribeEventsResult> {
    return this.#run((session) => unsubscribeWebhook(session, target, url))
  }

  #run<T>(operation: (session: Session) => Promise<T>): Promise<T> {
    return withConnection(this.#connect, operation, this.#onError)
  }
}
