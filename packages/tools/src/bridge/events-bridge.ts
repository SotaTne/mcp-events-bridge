import { createEventPipe } from '@mcp-events-polyfill/pipe'
import { createCallerPipe } from './caller-pipe'
import { createEventDelivery } from './event-delivery'
import { createEventKeeperByPrincipal } from './event-keeper-by-principal'
import { createMemoryEventStore } from './memory-event-store'
import { createPushSubscriber } from './push/push-subscriber'
import { createSubscriptionOperations } from './subscription-operations'
import type {
  AnyEventsBridge,
  BridgeMode,
  EventsBridge,
  EventsBridgeOptions,
  ListOperations,
  OptionsForEveryMode,
  PollOperations,
  SubscriptionOptions,
  WebhookOptions,
  ReadOperations,
  SubscribeOperations,
  WebhookOperations,
} from './types'
import { createWebhookSubscriber } from './webhook/webhook-subscriber'

type BridgePipeOptions = Required<OptionsForEveryMode>

/** What the overloads have in common. They say which modes need which options. */
interface AnyEventsBridgeOptions
  extends OptionsForEveryMode, Partial<SubscriptionOptions & WebhookOptions> {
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
export function createEventsBridge(options: EventsBridgeOptions<'webhook'>): EventsBridge<'webhook'>
export function createEventsBridge(
  options: EventsBridgeOptions<'poll' | 'webhook'>,
): EventsBridge<'poll' | 'webhook'>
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
    ...(modes.some((mode) => mode !== 'poll') &&
      assembleSubscriptionOperations(modes, { ...pipeOptions, ...subscriptionOptions })),
  }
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

/** Picks how to subscribe. Nothing past this point knows the modes. */
function assembleSubscriptionOperations(
  modes: readonly BridgeMode[],
  {
    fetch,
    onError,
    principalOf,
    store = createMemoryEventStore(),
    connector,
    onNotifyFail,
    onSubscriptionGap,
    onSubscriptionEnd,
    webhookMasterSecret,
    webhookStore,
    cursorStore,
  }: BridgePipeOptions & Partial<SubscriptionOptions & WebhookOptions>,
): SubscribeOperations & ReadOperations & Partial<WebhookOperations> {
  // The types already ask for these. This is for callers without them.
  if (!principalOf || !connector) {
    throw new TypeError('The push and webhook modes need principalOf and connector')
  }
  const keeper = createEventKeeperByPrincipal(store)
  const delivery = createEventDelivery({
    keeper,
    connector,
    onNotifyFail,
    onSubscriptionGap,
    onSubscriptionEnd,
    onError,
  })

  if (modes.includes('webhook')) {
    if (!webhookStore) throw new TypeError("The webhook mode needs the server's webhookStore")
    const subscriber = createWebhookSubscriber({
      pipeOf: (authInfo) => createCallerPipe({ fetch, onError }, authInfo),
      onError,
      ...delivery,
      masterSecret: webhookMasterSecret!,
      webhookStore,
      cursorStore,
    })
    return {
      ...createSubscriptionOperations({ principalOf, connector, keeper, subscriber }),
      createWebhookSender: subscriber.createWebhookSender,
    }
  }
  const subscriber = createPushSubscriber({
    pipeOf: (authInfoNow) =>
      createEventPipe({ fetch: async (request) => fetch(request, authInfoNow()), onError }),
    onError,
    ...delivery,
    cursorStore,
  })
  return createSubscriptionOperations({ principalOf, connector, keeper, subscriber })
}
