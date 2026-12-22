import { createEventPipe } from '@mcp-events-bridge/pipe'
import type {
  ListEventsResult,
  PollEventsRequestParams,
  PollEventsResult,
} from '@modelcontextprotocol/client/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'

export interface EventsBridgeOptions {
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

/**
 * MCP Events for callers that cannot speak it. Pass each call the caller's verified
 * `authInfo`, never one taken from tool arguments. It is `undefined` on a server without auth.
 */
export interface EventsBridge {
  /** Every event type the caller can poll. */
  list(authInfo: AuthInfo | undefined): Promise<Pick<ListEventsResult, 'events'>>
  /** What happened since the cursor. Without one, polling starts from now. */
  poll(params: PollParams, authInfo: AuthInfo | undefined): Promise<PollEventsResult>
}

export function createEventsBridge({
  fetch,
  onError = console.error,
}: EventsBridgeOptions): EventsBridge {
  const pipeFor = (authInfo: AuthInfo | undefined) =>
    createEventPipe({ fetch: (request) => fetch(request, authInfo), onError })

  return {
    async list(authInfo) {
      const { events } = await pipeFor(authInfo).list({})
      return { events: events.filter(({ delivery }) => delivery.includes('poll')) }
    },
    // Params may come straight from an agent, so only the known fields go on.
    async poll({ name, arguments: args, cursor, maxAgeMs, maxEvents }, authInfo) {
      return pipeFor(authInfo).poll({ name, arguments: args, cursor, maxAgeMs, maxEvents })
    },
  }
}
