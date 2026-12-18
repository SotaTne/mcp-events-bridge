import { createMemoryStore, type EventRef, type EventStore } from '@mcp-events-bridge/core'
import type {
  ListEventsRequestParams,
  PollEventsRequestParams,
} from '@modelcontextprotocol/core/ext/events'
import { expired, type Caller } from './caller'
import { createSubscriptions } from './subscriptions'
import type { EventsExtension, EventsOptions } from '@modelcontextprotocol/server/ext/events'
import { createEventPipe } from '@mcp-events-bridge/pipe'

type BridgeOptions = {
  onError(error: unknown): void
  getPrincipal: NonNullable<EventsOptions['getPrincipal']>
} & (
  | {
      modes?:
        | readonly ['subscribe']
        | readonly ['poll', 'subscribe']
        | readonly ['subscribe', 'poll']
      store?: EventStore
      onPublish(ref: EventRef, context: { principal: string }): void | Promise<void>
    }
  | { modes: readonly ['poll']; store?: never; onPublish?: never }
)

export type EventsBridgeOptions = BridgeOptions & { events: EventsExtension }
type EventPipe = Pick<ReturnType<typeof createEventPipe>, 'list' | 'poll' | 'subscribe'>

export type EventsBridge = ReturnType<typeof createEventsBridge>

export function createEventsBridge(options: EventsBridgeOptions) {
  return createBridgeWithPipe(createEventPipe(options.events, options.onError), options)
}

export function createBridgeWithPipe(pipe: EventPipe, options: BridgeOptions) {
  const modes: readonly string[] = options.modes ?? ['poll', 'subscribe']
  const poll = modes.includes('poll')
  const subscribe = modes.includes('subscribe')
  const notify = options.onPublish
  if (subscribe && !notify) throw new TypeError('Subscriptions require onPublish')

  const subscriptions =
    subscribe && notify
      ? createSubscriptions(pipe, options.store ?? createMemoryStore(), notify, options.onError)
      : undefined
  let closed = false

  function check({ principal, auth }: Caller) {
    if (closed || !principal || expired(auth)) throw new Error('Event access unavailable')
  }
  return {
    getPrincipal: options.getPrincipal,
    onError: options.onError,
    async list(caller: Caller, input: ListEventsRequestParams = {}) {
      check(caller)
      const { auth } = caller
      const page = await pipe.list(input, auth)
      const events = page.events
        .map((e) => ({
          ...e,
          delivery: e.delivery.filter((mode) =>
            mode === 'poll' ? poll : mode === 'push' && subscribe,
          ),
        }))
        .filter((e) => e.delivery.length)
      return { ...page, events }
    },
    poll: poll
      ? async (caller: Caller, input: PollEventsRequestParams) => {
          check(caller)
          return pipe.poll(input, caller.auth)
        }
      : undefined,
    subscribe:
      subscriptions &&
      (async (caller: Caller, input: Parameters<typeof subscriptions.subscribe>[1]) => {
        check(caller)
        return {
          id: await subscriptions.subscribe(caller, input),
          name: input.name,
          status: 'active',
        }
      }),
    unsubscribe:
      subscriptions &&
      (async (caller: Caller, input: Parameters<typeof subscriptions.unsubscribe>[1]) => {
        check(caller)
        return subscriptions.unsubscribe(caller, input)
      }),
    fetch:
      subscriptions &&
      (async (caller: Caller, id: string) => {
        check(caller)
        return subscriptions.fetch(caller, id)
      }),
    async close() {
      closed = true
      await subscriptions?.close()
    },
  }
}
