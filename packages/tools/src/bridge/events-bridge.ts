import { assertValidEventName, createMemoryStore } from '@mcp-events-bridge/core'
import { createEventPipe } from '@mcp-events-bridge/pipe'
import type { AuthInfo } from '@modelcontextprotocol/server'
import { createEventBox } from './event-box'
import { createPushSubscriptions } from './push-subscriptions'
import type {
  AnyEventsBridge,
  BaseOptions,
  BridgeMode,
  EventsBridge,
  EventsBridgeOptions,
  FetchOperations,
  ListOperations,
  PollOperations,
  SubscribeOperations,
  SubscriptionOptions,
} from './types'

type ConnectionOptions = Required<Pick<BaseOptions<BridgeMode>, 'fetch' | 'onError'>>

/** What the overloads have in common. They say which modes need which options. */
interface AnyOptions extends Omit<BaseOptions<BridgeMode>, 'modes'>, Partial<SubscriptionOptions> {
  modes: readonly BridgeMode[]
}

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
export function createEventsBridge(options: EventsBridgeOptions<'poll'>): EventsBridge<'poll'>
export function createEventsBridge(options: EventsBridgeOptions<'push'>): EventsBridge<'push'>
export function createEventsBridge(
  options: EventsBridgeOptions<'poll' | 'push'>,
): EventsBridge<'poll' | 'push'>
export function createEventsBridge({
  modes,
  fetch,
  onError = console.error,
  ...subscription
}: AnyOptions): AnyEventsBridge {
  const connection = { fetch, onError }
  return {
    ...listOperations(connection, modes),
    ...(modes.includes('poll') && pollOperations(connection)),
    ...(modes.includes('push') && pushOperations(connection, subscription)),
  }
}

function pipeFor({ fetch, onError }: ConnectionOptions, authInfo: AuthInfo | undefined) {
  return createEventPipe({ fetch: (request) => fetch(request, authInfo), onError })
}

function listOperations(
  connection: ConnectionOptions,
  modes: readonly BridgeMode[],
): ListOperations {
  return {
    async list(authInfo) {
      const { events } = await pipeFor(connection, authInfo).list({})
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

function pollOperations(connection: ConnectionOptions): PollOperations {
  return {
    async poll({ name, arguments: args, cursor, maxAgeMs, maxEvents }, authInfo) {
      const params = { name, arguments: args, cursor, maxAgeMs, maxEvents }
      return pipeFor(connection, authInfo).poll(params)
    },
  }
}

function pushOperations(
  { fetch, onError }: ConnectionOptions,
  {
    principalOf,
    store = createMemoryStore(),
    onPublish,
    onPublishFail,
    onSubscriptionEnd,
  }: Partial<SubscriptionOptions>,
): SubscribeOperations & FetchOperations {
  // The types already ask for these. This is for callers without them.
  if (!principalOf || !onPublish) {
    throw new TypeError('The push mode needs principalOf and onPublish')
  }

  const box = createEventBox(store)
  const push = createPushSubscriptions({
    fetch,
    onError,
    async deliver(principal, { name, data, eventId, timestamp }) {
      const ref = await box.put(principal, { name, data, eventId, timestamp })
      try {
        await onPublish(ref, { principal })
      } catch (error) {
        if (!onPublishFail) throw error
        await onPublishFail(error, { principal, ref })
      }
    },
    onEnd(end) {
      const notify = async () => onSubscriptionEnd?.(end)
      notify().catch(onError)
    },
  })

  function identify(authInfo: AuthInfo | undefined): string {
    const principal = principalOf!(authInfo)
    if (!principal) throw new Error('This needs a caller the server can identify')
    return principal
  }

  return {
    async subscribe({ name, arguments: args, cursor, maxAgeMs }, authInfo) {
      // A name that cannot go into a reference would fail on every event instead.
      assertValidEventName(name)
      await push.subscribe(
        identify(authInfo),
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
      if (!(await push.unsubscribe(identify(authInfo), { name, arguments: args }))) {
        throw new Error(`Not subscribed to ${name} with these arguments`)
      }
    },
    fetch: async (id, authInfo) => box.fetch(identify(authInfo), id),
  }
}
