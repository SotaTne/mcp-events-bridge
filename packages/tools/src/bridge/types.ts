import type { StoredEvent } from '@mcp-events-bridge/core'
import type {
  ListEventsResult,
  PollEventsRequestParams,
  PollEventsResult,
} from '@modelcontextprotocol/client/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'

// The bridge's public types. They must not mention Pipe, which is private: users of the
// published package could not resolve it.

/** A way for the agent to get events. The modes of a bridge decide which operations it has. */
export type BridgeMode = 'poll'

export interface EventsBridgeOptions<M extends BridgeMode> {
  /** What the bridge offers, at least one. */
  modes: readonly [M, ...M[]]
  /**
   * Sends a request to the MCP server that offers the events, as the given caller.
   * In process: `(request, authInfo) => handler.fetch(request, { authInfo })`.
   */
  fetch: (request: Request, authInfo: AuthInfo | undefined) => Promise<Response>
  /** Told when a connection fails to close after its call finished. Default: `console.error`. */
  onError?: (error: Error) => void
}

export type PollParams = Pick<
  PollEventsRequestParams,
  'name' | 'arguments' | 'cursor' | 'maxAgeMs' | 'maxEvents'
>

export interface ListOperations {
  /** The event types the caller can use, with the deliveries this bridge offers for each. */
  list(authInfo: AuthInfo | undefined): Promise<Pick<ListEventsResult, 'events'>>
}

export interface PollOperations {
  /** What happened since the cursor. Without one, polling starts from now. */
  poll(params: PollParams, authInfo: AuthInfo | undefined): Promise<PollEventsResult>
}

export interface FetchOperations {
  /** An event stored for the caller. `null` when there is none, or it is someone else's. */
  fetch(id: string, authInfo: AuthInfo | undefined): Promise<StoredEvent | null>
}

/**
 * MCP Events for callers that cannot speak it. Create one and share it. Pass each call the
 * caller's verified `authInfo`, never one taken from tool arguments. It is `undefined` on a
 * server without auth.
 */
export type EventsBridge<M extends BridgeMode> = ListOperations &
  ('poll' extends M ? PollOperations : unknown)
