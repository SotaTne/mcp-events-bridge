import { assertValidEventName, createMemoryStore } from '@mcp-events-bridge/core'
import type { EventOccurrence } from '@modelcontextprotocol/client/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import {
  createEventKeeperByPrincipal,
  type EventKeeperByPrincipal,
} from './event-keeper-by-principal'
import { createPushSubscriber } from './push/push-subscriber'
import { createWebhookSubscriber } from './webhook/webhook-subscriber'
import type {
  BridgeMode,
  OptionsForEveryMode,
  ReadOperations,
  SubscribeOperations,
  SubscriptionEnd,
  SubscriptionOptions,
  WebhookOperations,
  WebhookOptions,
} from './types'

export function createSubscriptionOperations(
  modes: readonly BridgeMode[],
  {
    fetch,
    onError,
    principalOf,
    store = createMemoryStore(),
    notify,
    onNotifyFail,
    onSubscriptionEnd,
    webhookMasterSecret,
  }: Required<OptionsForEveryMode> & Partial<SubscriptionOptions & WebhookOptions>,
): SubscribeOperations & ReadOperations & Partial<WebhookOperations> {
  // The types already ask for these. This is for callers without them.
  if (!principalOf || !notify) {
    throw new TypeError('The push and webhook modes need principalOf and notify')
  }

  const requirePrincipal = async (authInfo: AuthInfo | undefined): Promise<string> => {
    const principal = await principalOf(authInfo)
    if (!principal) throw new Error('This needs a caller the server can identify')
    return principal
  }
  const keeper = createEventKeeperByPrincipal(store)
  const subscriberOptions = {
    fetch,
    onError,
    deliver: (principal: string, event: EventOccurrence) =>
      keepAndNotify(principal, event, { keeper, notify, onNotifyFail, onError }),
    reportEnd: (end: SubscriptionEnd) => reportEnd(end, { onSubscriptionEnd, onError }),
  }
  const webhookSubscriber =
    modes.includes('webhook') &&
    createWebhookSubscriber({ ...subscriberOptions, masterSecret: webhookMasterSecret! })
  const subscriber = webhookSubscriber || createPushSubscriber(subscriberOptions)

  return {
    async subscribe({ name, arguments: args, cursor, maxAgeMs }, authInfo) {
      // A name that cannot go into a reference would fail on every event instead.
      assertValidEventName(name)
      const { expiresAt } = await subscriber.subscribe(
        await requirePrincipal(authInfo),
        { name, arguments: args, cursor, maxAgeMs },
        authInfo,
      )
      return { name, refreshBefore: expiresAt?.toISOString() ?? null }
    },
    async unsubscribe({ name, arguments: args }, authInfo) {
      const principal = await requirePrincipal(authInfo)
      if (!(await subscriber.unsubscribe(principal, { name, arguments: args }, authInfo))) {
        throw new Error(`Not subscribed to ${name} with these arguments`)
      }
    },
    read: async (id, authInfo) => keeper.read(await requirePrincipal(authInfo), id),
    ...(webhookSubscriber && { createWebhookSender: webhookSubscriber.createWebhookSender }),
  }
}

/** Rejects only when the event could not be kept, since sending it again helps only then. */
async function keepAndNotify(
  principal: string,
  { name, data, eventId, timestamp }: EventOccurrence,
  {
    keeper,
    notify,
    onNotifyFail,
    onError,
  }: Pick<SubscriptionOptions, 'notify' | 'onNotifyFail'> &
    Pick<Required<OptionsForEveryMode>, 'onError'> & { keeper: EventKeeperByPrincipal },
): Promise<void> {
  const ref = await keeper.keep(principal, { name, data, eventId, timestamp })
  try {
    await notify(ref, { principal })
  } catch (error) {
    if (!onNotifyFail) return onError(error as Error)
    const tellApplication = async () => onNotifyFail(error as Error, { principal, ref })
    await tellApplication().catch(onError)
  }
}

/** Without `onSubscriptionEnd`, only an end with an error is worth reporting. */
function reportEnd(
  end: SubscriptionEnd,
  {
    onSubscriptionEnd,
    onError,
  }: Pick<SubscriptionOptions, 'onSubscriptionEnd'> &
    Pick<Required<OptionsForEveryMode>, 'onError'>,
): void {
  if (onSubscriptionEnd) {
    const tellApplication = async () => onSubscriptionEnd(end)
    tellApplication().catch(onError)
  } else if (end.error) onError(end.error)
}
