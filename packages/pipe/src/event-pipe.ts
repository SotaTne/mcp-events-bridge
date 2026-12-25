import type {
  ListEventsRequestParams,
  ListEventsResult,
  PollEventsRequestParams,
  PollEventsResult,
  SubscribeEventsResult,
  UnsubscribeEventsResult,
} from '@modelcontextprotocol/core/ext/events'
import { withConnection, type Connector, type ConnectedClient } from './connection'
import { createFetchConnector } from './fetch-connector'
import { poll } from './poll'
import { subscribePush } from './push'
import { subscribeWebhook, unsubscribeWebhook } from './webhook'
import type {
  ConnectionCheck,
  EventPipe,
  PipeOptions,
  PushParams,
  PushStream,
  WebhookDestination,
  WebhookParams,
  SubscriptionTarget,
} from './types'

export function createEventPipe({ fetch, onError }: PipeOptions): EventPipe {
  return new Pipe(createFetchConnector(fetch, onError), onError)
}

// Decides how long each call's connection lives. One-shot calls connect, run and close.
// Push hands its connection to the stream, which closes it when the stream ends.
class Pipe implements EventPipe {
  readonly #connect: Connector
  readonly #onError: PipeOptions['onError']

  constructor(connect: Connector, onError: PipeOptions['onError']) {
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

  subscribeWebhook(
    params: WebhookParams,
    destination: WebhookDestination,
  ): Promise<SubscribeEventsResult> {
    return this.#run((connectedClient) => subscribeWebhook(connectedClient, params, destination))
  }

  unsubscribeWebhook(target: SubscriptionTarget, url: string): Promise<UnsubscribeEventsResult> {
    return this.#run((connectedClient) => unsubscribeWebhook(connectedClient, target, url))
  }

  #run<T>(operation: (connectedClient: ConnectedClient) => Promise<T>): Promise<T> {
    return withConnection(this.#connect, operation, this.#onError)
  }
}
