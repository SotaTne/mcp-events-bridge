import type { StoredEvent } from '@mcp-events-polyfill/core'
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

/** What a call to the bridge says about who makes it. */
export interface CallerRequest {
  principal: string
  authInfo: AuthInfo | undefined
  /** What the agent's client sent along with the tool call. Anyone can write anything here. */
  _meta: Record<string, unknown> | undefined
}

/** Whom a subscription is for, and which of their agents. */
export interface Recipient {
  principal: string
  /** What `destinationOf` answered when they subscribed. */
  destination?: string | undefined
}

export interface ConnectorMessage {
  /** To pass on as it is. It carries the ID of an event, never the data. */
  text: string
  /**
   * The same if the bridge has to send the same event to a subscription once more, so an
   * idempotency key for where the message goes. A message about anything else has an ID of its own.
   */
  id: string
}

/** Gets messages to one recipient, the one it was created for. */
export interface Connector {
  /**
   * Resolves once the message is handed over. Do not wait for the agent to act on it, as the next
   * event waits for this.
   */
  sendMessage(message: ConnectorMessage): void | Promise<void>
}

/** Events the agent can read, and which of them it was told of. The bridge makes the keys. */
export interface BridgeEventStore {
  /**
   * Stores the event, or leaves the one that is there as it is. `notified` says whether
   * `markNotified` was called for the key.
   */
  putIfAbsent(key: string, event: StoredEvent): Promise<{ notified: boolean }>
  /** Does nothing when the event is gone. */
  markNotified(key: string): Promise<void>
  /** `null` when there is no such event. */
  get(key: string): Promise<StoredEvent | null>
}

export interface SubscriptionOptions {
  /**
   * Who the caller is, exactly as the server's `getPrincipal` says. Never a shared client ID.
   *
   * Runs when the caller subscribes, unsubscribes, asks for the status or reads an event. Not when
   * an event comes.
   */
  principalOf: (authInfo: AuthInfo | undefined) => PrincipalIfKnown | Promise<PrincipalIfKnown>
  /**
   * Which of the caller's agents or conversations the request is from, to send its messages back
   * there. The bridge keeps the subscriptions of different destinations apart, so answer the same
   * for the same one. No secrets, as it goes into the callback URL of a webhook subscription.
   * Throw to refuse the call. Answer `undefined` when all of a principal's agents may share their
   * subscriptions.
   *
   * Runs when the caller subscribes, unsubscribes or asks for the status. Not when an event comes:
   * the request is long gone by then, so `createConnector` gets what this answered.
   */
  destinationOf: (request: CallerRequest) => string | undefined | Promise<string | undefined>
  /**
   * Creates the connector that gets messages to this recipient. It may choose among several kinds,
   * or leave that to another function like it. Throw when there is no way to reach them, such as
   * before they registered, and say what to do about it.
   *
   * Runs when the caller subscribes, sending nothing, so that the agent hears at once why messages
   * could not come. Then runs for every message: about each stored event, and about a gap in or
   * the end of the subscription when `onSubscriptionGap` or `onSubscriptionEnd` is left out. If it
   * throws then, `onNotifyFail` is told.
   */
  createConnector: (recipient: Recipient) => Connector | Promise<Connector>
  /**
   * Holds delivered events until the agent reads them. The bridge keeps users apart in it.
   * Default: this process's memory, up to 1,000 events. Whoever has the most loses theirs first.
   */
  store?: BridgeEventStore
  /**
   * Remembers how far each subscription got, so events from while there was no subscription, as
   * the server was down or the credentials had expired, can still come once the agent subscribes
   * again. Default: nothing is remembered, and those events
   * are lost.
   */
  cursorStore?: CursorStore
  /**
   * One message could not be sent, or its connector not created. More events still come, unlike after
   * `onSubscriptionEnd`. An event stays stored, so its message can be sent again. The bridge does
   * not retry unless the server sends the event again, and waits for this before the next event.
   * Default: the error goes to `onError`.
   */
  onNotifyFail?: (error: Error, message: UnsentMessage) => void | Promise<void>
  /**
   * Some events of a subscription may have been missed, for example because the server restarted.
   * Which ones, nobody can tell, and sometimes there were none. The subscription goes on, unlike
   * after `onSubscriptionEnd`. Default: the connector tells the agent to look at how things are
   * now.
   */
  onSubscriptionGap?: (gap: SubscriptionGap) => void | Promise<void>
  /**
   * A subscription made through this bridge ended, so no more events come. A single failed
   * notification does not end one: see `onNotifyFail`. Reconnecting and renewing do not count as
   * an end. Default: when the server terminated it, the connector tells the agent, and the
   * `error` goes to `onError`.
   *
   * An event's own `onUnsubscribe` cannot replace this. It also runs for clients that do not
   * use the bridge, and nothing in it tells the two apart, so it cannot know whom to tell.
   */
  onSubscriptionEnd?: (end: SubscriptionEnd) => void | Promise<void>
}

/** What could not be sent, and to whom. */
export interface UnsentMessage extends Recipient, ConnectorMessage {}

export interface SubscriptionGap extends SubscriptionTarget, Recipient {}

export interface SubscriptionEnd extends SubscriptionTarget, Recipient {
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
   * Every webhook's signing secret and host are computed from this one. At least 32 random
   * characters, the same in every process, kept like a password. Changing it stops the
   * subscriptions made with the old one, and `status` no longer shows them.
   */
  webhookMasterSecret: string
  /**
   * The same store the server's `EventsExtension` has. It is where `status` finds the caller's
   * subscriptions. The bridge only reads it: everyone's, one event type after another, unless
   * the store can list by principal.
   */
  webhookStore: WebhookSubscriptionStore | WebhookSubscriptionStoreByPrincipal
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
  /** The caller's own, as `destinationOf` answered. `null` when it named none. */
  destination: string | null
  subscriptions: {
    name: string
    arguments: Record<string, unknown>
    /** Where its events go. `null` when there was no destination to name. */
    destination: string | null
    /** How its events come. */
    delivery: Exclude<BridgeMode, 'poll'>
    /** When it was first made. Renewing does not change it. */
    createdAt: string
    /** As in `SubscribeResult`. */
    refreshBefore: string | null
  }[]
}

/** One of the caller's subscriptions, as `status` lists them. */
export interface UnsubscribeTarget extends SubscriptionTarget {
  /**
   * Where its events go, `null` when it has no destination. Without this field, `destinationOf` is
   * asked.
   */
  destination?: string | null | undefined
}

/** What came with the caller's request, for `destinationOf`. */
type RequestMeta = CallerRequest['_meta']

export interface SubscribeOperations {
  /** Subscribes the caller, or renews their subscription to the same event type and arguments. */
  subscribe: (
    params: SubscribeParams,
    authInfo: AuthInfo | undefined,
    _meta?: RequestMeta,
  ) => Promise<SubscribeResult>
  /**
   * The subscriptions the caller has now through this bridge, whichever destination they are for.
   * With `push`, only those of this process.
   */
  status: (authInfo: AuthInfo | undefined, _meta?: RequestMeta) => Promise<SubscriptionsStatus>
  /** @throws {Error} when the caller has no such subscription. */
  unsubscribe: (
    target: UnsubscribeTarget,
    authInfo: AuthInfo | undefined,
    _meta?: RequestMeta,
  ) => Promise<void>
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
