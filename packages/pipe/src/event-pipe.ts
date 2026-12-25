import type {
  ListEventsRequestParams,
  ListEventsResult,
  PollEventsRequestParams,
  PollEventsResult,
  SubscribeEventsResult,
  UnsubscribeEventsResult,
} from '@modelcontextprotocol/core/ext/events'
import { withConnection, type Connect, type ConnectedClient } from './connection'
import { createFetchConnect } from './fetch-connect'
import { poll } from './poll'
import { subscribePush } from './push'
import { subscribeWebhook, unsubscribeWebhook } from './webhook'
import type {
  ConnectionCheck,
  EventPipe,
  PipeOptions,
  PushParams,
  PushStream,
  WebhookOptions,
  WebhookParams,
  WebhookTarget,
} from './types'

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

  checkConnection(): Promise<ConnectionCheck> {
    return this.#run(async ({ client, events }) => {
      const { events: descriptors } = await events.list()
      return { protocolEra: client.getProtocolEra(), eventCount: descriptors.length }
    })
  }

  list(params: ListEventsRequestParams): Promise<ListEventsResult> {
    return this.#run(({ events }) => events.list(params))
  }

  poll(params: PollEventsRequestParams): Promise<PollEventsResult> {
    return this.#run((connectedClient) => poll(connectedClient, params))
  }

  async subscribePush(params: PushParams, signal?: AbortSignal): Promise<PushStream> {
    const connection = await this.#connect(signal)
    return subscribePush(connection, params, { signal, onError: this.#onError })
  }

  subscribeWebhook(params: WebhookParams, options: WebhookOptions): Promise<SubscribeEventsResult> {
    return this.#run((connectedClient) => subscribeWebhook(connectedClient, params, options))
  }

  unsubscribeWebhook(target: WebhookTarget, url: string): Promise<UnsubscribeEventsResult> {
    return this.#run((connectedClient) => unsubscribeWebhook(connectedClient, target, url))
  }

  #run<T>(operation: (connectedClient: ConnectedClient) => Promise<T>): Promise<T> {
    return withConnection(this.#connect, operation, this.#onError)
  }
}
