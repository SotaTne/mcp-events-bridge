import {
  type ClientExtension,
  type ClientExtensionContext,
  SdkError,
  SdkErrorCode,
} from '@modelcontextprotocol/client'
import { EVENTS_EXTENSION_ID, EVENTS_LIST_METHOD } from './constants'
import { EventsError, NoCompatibleDeliveryModeError } from './errors'
import { WebhookReceiver } from './receiver'
import { floorOf, isModeRefusal } from './recovery'
import { EventsConnection } from './request'
import {
  type DeliveryMode,
  type EventDescriptor,
  eventsCapabilityOf,
  type ListEventsResult,
} from './schemas'
import { type EventSubscription, type SubscribeOptions, SubscriptionQueue } from './subscription'
import { WebhookSubscriptions } from './webhook'

const DEFAULT_POLL_INTERVAL_FLOOR_MS = 1000

export interface EventsClientOptions {
  webhook?: { url: string; secretProvider?: () => string }
  pollIntervalFloorMs?: number
}

function selectWebhookDeliveryMode(
  eventName: string,
  offered: readonly DeliveryMode[],
  forced: DeliveryMode | undefined,
  webhookConfigured: boolean,
): 'webhook' {
  const usable: DeliveryMode[] =
    webhookConfigured && (forced === undefined || forced === 'webhook') ? ['webhook'] : []
  if (!usable.some((candidate) => offered.includes(candidate))) {
    throw new NoCompatibleDeliveryModeError(eventName, offered, usable)
  }
  return 'webhook'
}

export class EventsClientExtension implements ClientExtension {
  readonly id = EVENTS_EXTENSION_ID
  readonly #options: EventsClientOptions
  readonly #receiver = new WebhookReceiver()
  readonly #webhooks: WebhookSubscriptions | undefined
  #connection: EventsConnection | undefined

  constructor(options: EventsClientOptions = {}) {
    const floorMs = options.pollIntervalFloorMs ?? DEFAULT_POLL_INTERVAL_FLOOR_MS
    if (!(Number.isFinite(floorMs) && floorMs > 0)) {
      throw new TypeError(
        `pollIntervalFloorMs must be a positive finite number (got ${String(floorMs)})`,
      )
    }
    this.#options = options
    this.#webhooks =
      options.webhook === undefined
        ? undefined
        : new WebhookSubscriptions(options.webhook, this.#receiver, floorMs)
  }

  setup(ctx: ClientExtensionContext): void {
    if (this.#connection !== undefined) {
      throw new Error(
        "This EventsClientExtension is already in another client; pass a new one in each client's extensions option",
      )
    }
    this.#connection = new EventsConnection(ctx.client)
  }

  get supported(): boolean {
    const client = this.#connection?.client
    return (
      client !== undefined &&
      client.getProtocolEra() === 'modern' &&
      eventsCapabilityOf(client.getServerCapabilities()) !== undefined
    )
  }

  async list(params: { cursor?: string } = {}): Promise<ListEventsResult> {
    return this.#require(EVENTS_LIST_METHOD).list(params.cursor)
  }

  async subscribe<T = Record<string, unknown>>(
    options: SubscribeOptions,
  ): Promise<EventSubscription<T>> {
    const floor = floorOf(options)
    const connection = this.#require('subscribe')
    let descriptor = connection.descriptor(options.name)
    if (descriptor === undefined) {
      await connection.list()
      descriptor = connection.descriptor(options.name)
    }
    if (descriptor === undefined) {
      throw new EventsError('notFound', 'Event type not found', {
        kind: 'event',
      })
    }
    this.#select(options, descriptor)
    try {
      return await this.#start<T>(options, connection, floor)
    } catch (error) {
      if (!isModeRefusal(error)) throw error
      let fresh: EventDescriptor | undefined
      try {
        await connection.list()
        fresh = connection.descriptor(options.name)
      } catch {
        throw error
      }
      if (fresh === undefined) throw error
      this.#select(options, fresh)
      throw error
    }
  }

  createWebhookHandler(): (request: Request) => Promise<Response> {
    const receiver = this.#receiver
    return (request) => receiver.handle(request)
  }

  #select(options: SubscribeOptions, descriptor: EventDescriptor): 'webhook' {
    return selectWebhookDeliveryMode(
      options.name,
      descriptor.delivery,
      options.delivery,
      this.#options.webhook !== undefined,
    )
  }

  async #start<T>(
    options: SubscribeOptions,
    connection: EventsConnection,
    floor: number | undefined,
  ): Promise<EventSubscription<T>> {
    const queue = new SubscriptionQueue<T>('webhook', options.cursor ?? null)
    const context = {
      subscription: { ...options },
      queue,
      connection,
      ...(floor !== undefined && { floor }),
    }
    try {
      await queue.run(this.#webhooks!.driver(context))
    } catch (error) {
      await queue.cancel()
      throw error
    }
    return queue
  }

  #require(method: string): EventsConnection {
    const connection = this.#connection
    if (connection === undefined) {
      throw new Error(
        `No client was constructed with this EventsClientExtension; pass it in the client's extensions option before ${method}`,
      )
    }
    if (!this.supported) {
      throw new SdkError(
        SdkErrorCode.CapabilityNotSupported,
        `Server does not support the ${EVENTS_EXTENSION_ID} extension (required for ${method})`,
      )
    }
    return connection
  }
}
