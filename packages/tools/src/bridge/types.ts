import type { EventRef, EventStore, StoredEvent } from '@mcp-events-polyfill/core'
import type {
  ListEventsResult,
  PollEventsRequestParams,
  PollEventsResult,
} from '@modelcontextprotocol/client/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type {
  WebhookSender,
  WebhookSubscriptionRecord,
  WebhookSubscriptionStore,
} from '@modelcontextprotocol/server/ext/events'

// The bridge's public types. They must not mention Pipe, which is private: users of the
// published package could not resolve it.

/** A way for the agent to get events. The modes of a bridge decide which operations it has. */
export type BridgeMode = 'poll' | 'push' | 'webhook'

/** `T` when one of the modes subscribes. */
type WhenSubscribing<M extends BridgeMode, T> = 'push' extends M
  ? T
  : 'webhook' extends M
    ? T
    : unknown

/** Every mode of `M` exactly once, in any order. So the types never promise a mode left out. */
type ExactModes<M extends BridgeMode, Next extends M = M> = [M] extends [never]
  ? readonly []
  : Next extends M
    ? readonly [Next, ...ExactModes<Exclude<M, Next>>]
    : never

/** What the bridge needs whatever it offers. */
export interface OptionsForEveryMode {
  /**
   * Sends a request to the MCP server that offers the events, as the given caller.
   * In process: `(request, authInfo) => mcpHandler.fetch(request, { authInfo })`.
   */
  fetch: (request: Request, authInfo: AuthInfo | undefined) => Promise<Response>
  /**
   * Told of failures that nobody waits for: a connection that is retried or fails to close,
   * an event that could not be stored. A call that fails rejects instead.
   * Default: `console.error`.
   */
  onError?: (error: Error) => void
}

/** Nothing when the caller cannot be identified. */
type PrincipalIfKnown = string | null | undefined

export interface SubscriptionOptions {
  /**
   * Who the caller is, exactly as the server's `getPrincipal` says. Never a shared client ID.
   * Asked on every call to the bridge, and not again while a subscription runs.
   */
  principalOf: (authInfo: AuthInfo | undefined) => PrincipalIfKnown | Promise<PrincipalIfKnown>
  /**
   * Holds delivered events until the agent reads them. The bridge keeps users apart in it.
   * Default: this process's memory, up to 1,000 events.
   */
  store?: EventStore
  /**
   * Tells the principal about a stored event. The reference carries an ID, never the data. The same
   * event may come to a subscription again, and then has the same `ref.id`.
   */
  notify: (ref: EventRef, to: { principal: string }) => void | Promise<void>
  /**
   * `notify` failed for one event. More events still come, unlike after `onSubscriptionEnd`.
   * The event stays stored, so its `ref` can be sent again. The bridge does not retry, and
   * waits for this before the next event. Default: the error goes to `onError`.
   */
  onNotifyFail?: (
    error: Error,
    failed: { principal: string; ref: EventRef },
  ) => void | Promise<void>
  /**
   * Some events of a subscription may have been missed, for example because the server restarted.
   * Which ones, nobody can tell, and sometimes there were none. The subscription goes on, unlike
   * after `onSubscriptionEnd`. Tell the principal from here to look at how things are now.
   * Default: an error that names only the event type goes to `onError`.
   */
  onSubscriptionGap?: (gap: SubscriptionGap) => void | Promise<void>
  /**
   * A subscription made through this bridge ended, so no more events come. A single failed
   * notification does not end one: see `onNotifyFail`. Tell the principal from here if
   * `reason` calls for it. Reconnecting and renewing do not count as an end. Default: the
   * `error` of a terminated one goes to `onError`.
   *
   * An event's own `onUnsubscribe` cannot replace this. It also runs for clients that do not
   * use the bridge, and nothing in it tells the two apart, so it cannot know whom to tell.
   */
  onSubscriptionEnd?: (end: SubscriptionEnd) => void | Promise<void>
}

export interface SubscriptionGap extends SubscriptionTarget {
  principal: string
}

export interface SubscriptionEnd extends SubscriptionTarget {
  principal: string
  /**
   * - `unsubscribed`: the principal asked for it.
   * - `expired`: their credentials ended. Noticed at the next event or reconnection. Only with
   *   `push`: a webhook subscription expires on the server, which tells nobody.
   * - `terminated`: the server ended it or refused to go on. `error` says why.
   */
  reason: 'unsubscribed' | 'expired' | 'terminated'
  error?: Error
}

export type EventsBridgeOptions<M extends BridgeMode> = {
  /** What the bridge offers, at least one. It decides the other options and the operations. */
  modes: ExactModes<M>
} & OptionsForEveryMode &
  WhenSubscribing<M, SubscriptionOptions> &
  ('webhook' extends M ? WebhookOptions : unknown)

/** A server's store that can also list one principal's subscriptions without reading the rest. */
export interface WebhookSubscriptionStoreByPrincipal extends WebhookSubscriptionStore {
  /** The principal is the one in the records, which the server's `getPrincipal` named. */
  listWebhookSubscriptionsByPrincipal(principal: string): AsyncIterable<WebhookSubscriptionRecord>
}

export interface WebhookOptions {
  /**
   * Every webhook's signing secret is computed from this one. At least 32 random characters,
   * the same in every process, kept like a password. Changing it stops the subscriptions made
   * with the old one until they are renewed.
   */
  webhookMasterSecret: string
  /**
   * The same store the server's `EventsExtension` has. It is where `status` finds the caller's
   * subscriptions. The bridge only reads it: everyone's, one event type after another, unless
   * the store can list by principal.
   */
  webhookStore: WebhookSubscriptionStore | WebhookSubscriptionStoreByPrincipal
  /**
   * Remembers how far each subscription got, so events from while the server was down or the
   * subscription had lapsed can still come. Default: nothing is remembered, and those events
   * are lost.
   */
  cursorStore?: CursorStore
}

/** One cursor per subscription, under a key the bridge makes. */
export interface CursorStore {
  get(key: string): Promise<string | null>
  put(key: string, cursor: string): Promise<void>
  delete(key: string): Promise<void>
}

export type PollParams = Pick<
  PollEventsRequestParams,
  'name' | 'arguments' | 'cursor' | 'maxAgeMs' | 'maxEvents'
>

export interface ListOperations {
  /** The event types the caller can use, with the modes this bridge offers for each. */
  list: (authInfo: AuthInfo | undefined) => Promise<Pick<ListEventsResult, 'events'>>
}

export interface PollOperations {
  /** What happened since the cursor. Without one, polling starts from now. */
  poll: (params: PollParams, authInfo: AuthInfo | undefined) => Promise<PollEventsResult>
}

export interface SubscriptionTarget {
  name: string
  arguments?: Record<string, unknown> | undefined
}

export interface SubscribeParams extends SubscriptionTarget {
  /**
   * Starts from this position, or from now with `null`. Without it, a subscription starts from
   * where the `cursorStore` says it got to, or from now.
   */
  cursor?: string | null | undefined
  maxAgeMs?: number | undefined
}

export interface SubscribeResult {
  name: string
  /** The subscription ends then unless it is made again before. `null` means it does not. */
  refreshBefore: string | null
}

export interface SubscriptionsStatus {
  /** The server's clock, to compare the other times with. An agent may not know the time. */
  now: string
  subscriptions: {
    name: string
    arguments: Record<string, unknown>
    /** How its events come. */
    delivery: Exclude<BridgeMode, 'poll'>
    /** When it was first made. Renewing does not change it. */
    createdAt: string
    /** As in `SubscribeResult`. */
    refreshBefore: string | null
  }[]
}

export interface SubscribeOperations {
  /** Subscribes the caller, or renews their subscription to the same event type and arguments. */
  subscribe: (params: SubscribeParams, authInfo: AuthInfo | undefined) => Promise<SubscribeResult>
  /**
   * The subscriptions the caller has now through this bridge. With `push`, only those of this
   * process.
   */
  status: (authInfo: AuthInfo | undefined) => Promise<SubscriptionsStatus>
  /** @throws {Error} when the caller has no such subscription. */
  unsubscribe: (target: SubscriptionTarget, authInfo: AuthInfo | undefined) => Promise<void>
}

export interface WebhookOperations {
  /**
   * The `webhookSender` for the server's `EventsExtension`. It hands the webhooks of this
   * bridge's subscriptions to the bridge in process. Others go to `passthrough`, or fail as
   * connection_refused without it.
   */
  createWebhookSender: (options?: { passthrough?: WebhookSender | undefined }) => WebhookSender
}

export interface ReadOperations {
  /** An event stored for the caller. `null` when there is none, or it is someone else's. */
  read: (id: string, authInfo: AuthInfo | undefined) => Promise<StoredEvent | null>
}

/**
 * MCP Events for callers that cannot speak it. Create one and share it. Pass each call the
 * caller's verified `authInfo`, never one taken from tool arguments. It is `undefined` on a
 * server without auth.
 */
export type EventsBridge<M extends BridgeMode> = ListOperations &
  ('poll' extends M ? PollOperations : unknown) &
  WhenSubscribing<M, SubscribeOperations & ReadOperations> &
  ('webhook' extends M ? WebhookOperations : unknown)

/** A bridge of any modes. The operations it has tell which. */
export type AnyEventsBridge = ListOperations &
  Partial<PollOperations & SubscribeOperations & ReadOperations & WebhookOperations>
