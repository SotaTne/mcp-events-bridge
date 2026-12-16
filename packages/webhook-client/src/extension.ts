import type { ClientExtension, ClientExtensionContext } from '@modelcontextprotocol/client'
import {
  EVENTS_EXTENSION_ID,
  EventsClientExtension as OfficialEventsClientExtension,
} from 'sdk-client-preview/ext/events'
import type {
  EventsClientOptions,
  EventSubscription,
  ListEventsResult,
  SubscribeOptions,
} from 'sdk-client-preview/ext/events'

import { installCloseListeners } from './close-listeners'
import { hidePushDelivery } from './without-push'

type OfficialContext = Parameters<OfficialEventsClientExtension['setup']>[0]

/**
 * The official MCP Events client extension, set up on a `@modelcontextprotocol/client` 2.5
 * `Client`. On top of the official class it does through public APIs what 2.5 cannot do for it:
 *
 * - tells its subscriptions when the client's connection closes or a fresh connect replaces it;
 * - never selects push delivery, which needs a stream a 2.5 `Client` cannot open: a subscription
 *   uses webhook (with the `webhook` option set) or poll.
 *
 * The rest is the official `EventsClientExtension` of `@modelcontextprotocol/client/ext/events`.
 */
export class EventsClientExtension implements ClientExtension {
  /** The extension identifier the client declares. */
  readonly id = EVENTS_EXTENSION_ID
  readonly #official: OfficialEventsClientExtension

  /** @throws {TypeError} when `pollIntervalFloorMs` is not a positive finite number. */
  constructor(options?: EventsClientOptions) {
    this.#official = new OfficialEventsClientExtension(options)
  }

  /** Binds this instance to the client that lists it in `extensions`. One client per instance. */
  setup(ctx: ClientExtensionContext): void {
    installCloseListeners(ctx.client)
    hidePushDelivery(ctx.client)
    this.#official.setup(ctx as unknown as OfficialContext)
  }

  /** The server advertised the extension and the connection is on protocol `2026-07-28` or later. */
  get supported(): boolean {
    return this.#official.supported
  }

  /** Lists the server's event types; push is left out of their delivery modes. */
  list(params?: { cursor?: string }): Promise<ListEventsResult> {
    return this.#official.list(params)
  }

  /** Subscribes to an event type by webhook (with the `webhook` option set) or poll. */
  subscribe<T = Record<string, unknown>>(options: SubscribeOptions): Promise<EventSubscription<T>> {
    return this.#official.subscribe<T>(options)
  }

  /** The receiver to mount at `webhook.url`. */
  createWebhookHandler(): (request: Request) => Promise<Response> {
    return this.#official.createWebhookHandler()
  }
}
