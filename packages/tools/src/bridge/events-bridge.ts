import { createEventPipe } from '@mcp-events-bridge/pipe'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { BridgeMode, EventsBridge, EventsBridgeOptions } from './types'

/**
 * @example
 * ```ts
 * const bridge = createEventsBridge({
 *   modes: ['poll'],
 *   fetch: (request, authInfo) => handler.fetch(request, { authInfo }),
 * })
 * registerEventsTools(server, bridge)
 * ```
 */
export function createEventsBridge<const M extends BridgeMode>(
  options: EventsBridgeOptions<M>,
): EventsBridge<M>
export function createEventsBridge({
  fetch,
  onError = console.error,
}: EventsBridgeOptions<'poll'>): EventsBridge<'poll'> {
  const pipeFor = (authInfo: AuthInfo | undefined) =>
    createEventPipe({ fetch: (request) => fetch(request, authInfo), onError })

  return {
    async list(authInfo) {
      const { events } = await pipeFor(authInfo).list({})
      return {
        events: events
          .filter(({ delivery }) => delivery.includes('poll'))
          .map((event) => ({ ...event, delivery: ['poll'] })),
      }
    },
    // Params may come straight from an agent, so only the known fields go on.
    async poll({ name, arguments: args, cursor, maxAgeMs, maxEvents }, authInfo) {
      return pipeFor(authInfo).poll({ name, arguments: args, cursor, maxAgeMs, maxEvents })
    },
  }
}
