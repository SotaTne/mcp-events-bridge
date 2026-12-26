import { assertValidEventName, createMemoryStore } from '@mcp-events-bridge/core'
import { createEventPipe } from '@mcp-events-bridge/pipe'
import type { AuthInfo } from '@modelcontextprotocol/server'
import { createEventKeeperByPrincipal } from './event-keeper-by-principal'
import { createPushSubscriber } from './push-subscriber'
import type {
  AnyEventsBridge,
  CommonOptions,
  BridgeMode,
  EventsBridge,
  EventsBridgeOptions,
  FetchOperations,
  ListOperations,
  PollOperations,
  SubscribeOperations,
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
    ...(modes.includes('push') && createPushOperations(pipeOptions, subscriptionOptions)),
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

function createPushOperations(
  { fetch, onError }: BridgePipeOptions,
  {
    principalOf,
    store = createMemoryStore(),
    notify,
    onNotifyFail,
    onSubscriptionEnd,
  }: Partial<SubscriptionOptions>,
): SubscribeOperations & FetchOperations {
  // The types already ask for these. This is for callers without them.
  if (!principalOf || !notify) {
    throw new TypeError('The push mode needs principalOf and notify')
  }

  const keeper = createEventKeeperByPrincipal(store)
  const subscriber = createPushSubscriber({
    fetch,
    onError,
    async deliver(principal, { name, data, eventId, timestamp }) {
      const ref = await keeper.keep(principal, { name, data, eventId, timestamp })
      try {
        await notify(ref, { principal })
      } catch (error) {
        if (!onNotifyFail) throw error
        await onNotifyFail(error as Error, { principal, ref })
      }
    },
    reportEnd(end) {
      if (onSubscriptionEnd) {
        const tellApplication = async () => onSubscriptionEnd(end)
        tellApplication().catch(onError)
      } else if (end.error) onError(end.error)
    },
  })

  function requirePrincipal(authInfo: AuthInfo | undefined): string {
    const principal = principalOf!(authInfo)
    if (!principal) throw new Error('This needs a caller the server can identify')
    return principal
  }

  return {
    async subscribe({ name, arguments: args, cursor, maxAgeMs }, authInfo) {
      // A name that cannot go into a reference would fail on every event instead.
      assertValidEventName(name)
      await subscriber.subscribe(
        requirePrincipal(authInfo),
        { name, arguments: args, cursor, maxAgeMs },
        authInfo,
      )
      const expiresAt = authInfo?.expiresAt
      return {
        name,
        refreshBefore: expiresAt === undefined ? null : new Date(expiresAt * 1000).toISOString(),
      }
    },
    async unsubscribe({ name, arguments: args }, authInfo) {
      if (!(await subscriber.unsubscribe(requirePrincipal(authInfo), { name, arguments: args }))) {
        throw new Error(`Not subscribed to ${name} with these arguments`)
      }
    },
    fetch: async (id, authInfo) => keeper.fetch(requirePrincipal(authInfo), id),
  }
}
