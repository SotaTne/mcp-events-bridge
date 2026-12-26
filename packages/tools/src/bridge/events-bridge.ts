import { createEventPipe } from '@mcp-events-bridge/pipe'
import type { AuthInfo } from '@modelcontextprotocol/server'
import { createSubscriptionOperations } from './subscription-operations'
import type {
  AnyEventsBridge,
  CommonOptions,
  BridgeMode,
  EventsBridge,
  EventsBridgeOptions,
  ListOperations,
  PollOperations,
  SubscriptionOptions,
} from './types'

type BridgePipeOptions = Required<Pick<CommonOptions<BridgeMode>, 'fetch' | 'onError'>>

/** What the overloads have in common. They say which modes need which options. */
interface AnyEventsBridgeOptions
  extends Omit<CommonOptions<BridgeMode>, 'modes'>, Partial<SubscriptionOptions> {
  modes: readonly BridgeMode[]
}

/**
 * @example
 * ```ts
 * const bridge = createEventsBridge({
 *   modes: ['poll'],
 *   fetch: (request, authInfo) => mcpHandler.fetch(request, { authInfo }),
 * })
 * registerEventsTools(server, bridge)
 * ```
 */
export function createEventsBridge(options: EventsBridgeOptions<'poll'>): EventsBridge<'poll'>
export function createEventsBridge(options: EventsBridgeOptions<'push'>): EventsBridge<'push'>
export function createEventsBridge(
  options: EventsBridgeOptions<'poll' | 'push'>,
): EventsBridge<'poll' | 'push'>
export function createEventsBridge({
  modes,
  fetch,
  onError = console.error,
  ...subscriptionOptions
}: AnyEventsBridgeOptions): AnyEventsBridge {
  const pipeOptions = { fetch, onError }
  return {
    ...createListOperations(pipeOptions, modes),
    ...(modes.includes('poll') && createPollOperations(pipeOptions)),
    ...(modes.includes('push') &&
      createSubscriptionOperations({ ...pipeOptions, ...subscriptionOptions })),
  }
}

function createCallerPipe({ fetch, onError }: BridgePipeOptions, authInfo: AuthInfo | undefined) {
  return createEventPipe({ fetch: (request) => fetch(request, authInfo), onError })
}

function createListOperations(
  pipeOptions: BridgePipeOptions,
  modes: readonly BridgeMode[],
): ListOperations {
  return {
    async list(authInfo) {
      const { events } = await createCallerPipe(pipeOptions, authInfo).list({})
      return {
        events: events
          .map((event) => ({
            ...event,
            delivery: event.delivery.filter((mode) => modes.some((offered) => offered === mode)),
          }))
          .filter(({ delivery }) => delivery.length > 0),
      }
    },
  }
}

// Params may come straight from an agent, so the operations pass on only the fields they know.

function createPollOperations(pipeOptions: BridgePipeOptions): PollOperations {
  return {
    async poll({ name, arguments: args, cursor, maxAgeMs, maxEvents }, authInfo) {
      const params = { name, arguments: args, cursor, maxAgeMs, maxEvents }
      return createCallerPipe(pipeOptions, authInfo).poll(params)
    },
  }
}
