import { createEventPipe, type EventPipe } from '@mcp-events-bridge/pipe'
import type { DeliveryMode } from '@modelcontextprotocol/client/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import { createEventBox } from './event-box'
import { createPushStreams } from './push-streams'
import { createSubscriptions } from './subscriptions'
import type {
  BaseOptions,
  EventsBridge,
  EventsBridgeOptions,
  ListOperations,
  PollOperations,
  SubscribeOperations,
  SubscriptionOptions,
  WebhookReceiving,
} from './types'
import { createWebhookSubscriptions } from './webhook-subscriptions'

/** The options before the types have told which modes there are. */
type AnyOptions = BaseOptions<DeliveryMode> &
  Partial<SubscriptionOptions> & { webhook?: WebhookReceiving }
type PipeFor = (authInfo: AuthInfo | undefined) => EventPipe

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
export function createEventsBridge<const M extends DeliveryMode>(
  options: EventsBridgeOptions<M>,
): EventsBridge<M>
export function createEventsBridge(
  options: AnyOptions,
): ListOperations & Partial<PollOperations & SubscribeOperations> {
  const { modes, fetch, onError = console.error } = options
  const pipeFor: PipeFor = (authInfo) =>
    createEventPipe({ fetch: (request) => fetch(request, authInfo), onError })

  const base: ListOperations = {
    modes,
    async list(authInfo) {
      const { events } = await pipeFor(authInfo).list({})
      return {
        events: events
          .map((event) => ({
            ...event,
            delivery: event.delivery.filter((mode) => modes.includes(mode)),
          }))
          .filter(({ delivery }) => delivery.length > 0),
      }
    },
  }

  return {
    ...base,
    ...(modes.includes('poll') && pollOperations(pipeFor)),
    ...(modes.some((mode) => mode !== 'poll') && subscribeOperations(options, pipeFor, onError)),
  }
}

function pollOperations(pipeFor: PipeFor): PollOperations {
  return {
    // Params may come straight from an agent, so only the known fields go on.
    poll: async ({ name, arguments: args, cursor, maxAgeMs, maxEvents }, authInfo) =>
      pipeFor(authInfo).poll({ name, arguments: args, cursor, maxAgeMs, maxEvents }),
  }
}

function subscribeOperations(
  { modes, principalOf, store, onPublish, webhook }: AnyOptions,
  pipeFor: PipeFor,
  onError: (error: Error) => void,
): SubscribeOperations {
  // The types already ask for these. This is for callers without them.
  if (!principalOf || !store || !onPublish) {
    throw new TypeError('The push and webhook modes need principalOf, store and onPublish')
  }
  if (modes.includes('webhook') && !webhook) {
    throw new TypeError('The webhook mode needs webhook: { inbox, masterSecret }')
  }

  const box = createEventBox(store, onPublish)
  const subscriptions = createSubscriptions({
    deliveries: modes.filter((mode) => mode !== 'poll'),
    push: modes.includes('push') ? createPushStreams(onError) : undefined,
    webhooks:
      modes.includes('webhook') && webhook
        ? createWebhookSubscriptions(webhook, box.deliver, onError)
        : undefined,
    box,
  })

  function identify(authInfo: AuthInfo | undefined): string {
    const principal = principalOf!(authInfo)
    if (!principal) throw new Error('This needs a caller the server can identify')
    return principal
  }
  const callerOf = (authInfo: AuthInfo | undefined) => ({
    principal: identify(authInfo),
    authInfo,
    pipe: pipeFor(authInfo),
  })

  return {
    subscribe: async (params, authInfo) => subscriptions.subscribe(callerOf(authInfo), params),
    unsubscribe: async (target, authInfo) => subscriptions.unsubscribe(callerOf(authInfo), target),
    fetch: async (id, authInfo) => box.fetch(identify(authInfo), id),
    close: subscriptions.close,
  }
}
