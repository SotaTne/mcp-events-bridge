import type { EventRef, EventStore, StoredEvent } from '@mcp-events-bridge/core'
import type {
  DeliveryMode,
  ListEventsResult,
  PollEventsRequestParams,
  PollEventsResult,
} from '@modelcontextprotocol/client/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { WebhookInbox } from '../webhook/inbox'

// The bridge's public types. They must not mention Pipe, which is private: users of the
// published package could not resolve it.

export interface BaseOptions<M extends DeliveryMode> {
  /**
   * What the bridge offers, at least one, in any combination. It decides which other options
   * are needed and which operations and tools there are. With both `push` and `webhook`, the
   * one written first is used unless a subscriber asks for the other.
   */
  modes: readonly [M, ...M[]]
  /**
   * Sends a request to the MCP server that offers the events, as the given caller.
   * In process: `(request, authInfo) => handler.fetch(request, { authInfo })`.
   */
  fetch: (request: Request, authInfo: AuthInfo | undefined) => Promise<Response>
  /** Told of failures no caller is waiting for, such as a stream that broke. Default: `console.error`. */
  onError?: (error: Error) => void
}

export interface SubscriptionOptions {
  /** Who the caller is, exactly as the server's `getPrincipal` says. Never a shared client ID. */
  principalOf: (authInfo: AuthInfo | undefined) => string | null | undefined
  /** Holds delivered events until the agent fetches them. The bridge keeps users apart in it. */
  store: EventStore
  onPublish: OnPublish
}

/** Tells the principal about a stored event. The reference carries an ID, never the payload. */
export type OnPublish = (ref: EventRef, to: { principal: string }) => void | Promise<void>

export interface WebhookReceiving {
  /** The inbox your `EventsExtension` sends to, through `createWebhookSender({ inbox })`. */
  inbox: WebhookInbox
  /** Signs the webhooks. At least 32 random characters, the same in every process. */
  masterSecret: string
}

type Deliveries<M extends DeliveryMode> = Extract<M, SubscriptionDelivery>
/** `Part` when the modes include a way to subscribe. */
type WhenSubscribing<M extends DeliveryMode, Part> = [Deliveries<M>] extends [never]
  ? unknown
  : Part

export type EventsBridgeOptions<M extends DeliveryMode = DeliveryMode> = BaseOptions<M> &
  WhenSubscribing<M, SubscriptionOptions> &
  ('webhook' extends M ? { webhook: WebhookReceiving } : unknown)

export type PollParams = Pick<
  PollEventsRequestParams,
  'name' | 'arguments' | 'cursor' | 'maxAgeMs' | 'maxEvents'
>

export interface ListOperations<M extends DeliveryMode = DeliveryMode> {
  readonly modes: readonly M[]
  /** The event types the caller can use, with the deliveries this bridge offers for each. */
  list(authInfo: AuthInfo | undefined): Promise<Pick<ListEventsResult, 'events'>>
}

export interface PollOperations {
  /** What happened since the cursor. Without one, polling starts from now. */
  poll(params: PollParams, authInfo: AuthInfo | undefined): Promise<PollEventsResult>
}

export interface SubscriptionTarget {
  name: string
  arguments?: Record<string, unknown> | undefined
}

/** How a subscribed event reaches the bridge. The agent is told the same way for both. */
export type SubscriptionDelivery = 'push' | 'webhook'

export interface SubscribeParams<
  D extends SubscriptionDelivery = SubscriptionDelivery,
> extends SubscriptionTarget {
  /** Starts from this position. Without it, the subscription starts from now. */
  cursor?: string | null | undefined
  maxAgeMs?: number | undefined
  /** Default: the first of the bridge's `modes` that the event type offers. */
  delivery?: D | undefined
}

export interface SubscribeResult<D extends SubscriptionDelivery = SubscriptionDelivery> {
  name: string
  delivery: D
  /** When the subscription ends unless it is made again before. `null` means it does not. */
  refreshBefore: string | null
}

export interface SubscribeOperations<D extends SubscriptionDelivery = SubscriptionDelivery> {
  /** Subscribes the caller, or renews their subscription to the same event type and arguments. */
  subscribe(params: SubscribeParams<D>, authInfo: AuthInfo | undefined): Promise<SubscribeResult<D>>
  /** @throws {Error} when the caller has no such subscription. */
  unsubscribe(target: SubscriptionTarget, authInfo: AuthInfo | undefined): Promise<void>
  /** An event delivered to the caller. `null` when there is none, or it is someone else's. */
  fetch(id: string, authInfo: AuthInfo | undefined): Promise<StoredEvent | null>
  /** Ends this process's push streams and stops receiving webhooks here. */
  close(): Promise<void>
}

/**
 * MCP Events for callers that cannot speak it. Create one and share it. Pass each call the
 * caller's verified `authInfo`, never one taken from tool arguments. It is `undefined` on a
 * server without auth.
 */
export type EventsBridge<M extends DeliveryMode = DeliveryMode> = ListOperations<M> &
  ('poll' extends M ? PollOperations : unknown) &
  WhenSubscribing<M, SubscribeOperations<Deliveries<M>>>
