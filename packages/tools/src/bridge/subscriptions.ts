import { assertValidEventName } from '@mcp-events-bridge/core'
import type { EventPipe } from '@mcp-events-bridge/pipe'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { PushStreams } from './push-streams'
import { targetKey } from './subscription-key'
import type {
  SubscribeParams,
  SubscribeResult,
  SubscriptionDelivery,
  SubscriptionTarget,
} from './types'
import type { WebhookSubscriptions } from './webhook-subscriptions'
import type { EventBox } from './event-box'

interface SubscriptionsOptions {
  /** In order of preference. */
  deliveries: readonly SubscriptionDelivery[]
  push: PushStreams | undefined
  webhooks: WebhookSubscriptions | undefined
  box: EventBox
}

interface Caller {
  principal: string
  authInfo: AuthInfo | undefined
  pipe: EventPipe
}

/** One subscription per principal, event type and arguments, whichever way it is delivered. */
export function createSubscriptions({ deliveries, push, webhooks, box }: SubscriptionsOptions) {
  const pushKey = (principal: string, target: SubscriptionTarget) =>
    JSON.stringify([principal, targetKey(target)])

  async function choose(pipe: EventPipe, name: string): Promise<SubscriptionDelivery | undefined> {
    if (deliveries.length === 1) return deliveries[0]
    const { events } = await pipe.list({})
    const offered = events.find((event) => event.name === name)?.delivery ?? []
    // With nothing in common, the server answers why the first one is refused.
    return deliveries.find((delivery) => offered.includes(delivery)) ?? deliveries[0]
  }

  return {
    async subscribe(
      { principal, authInfo, pipe }: Caller,
      { name, arguments: args, cursor, maxAgeMs, delivery }: SubscribeParams,
    ): Promise<SubscribeResult> {
      // A name that cannot go into a reference would fail on every delivery instead.
      assertValidEventName(name)
      const chosen = delivery ?? (await choose(pipe, name))
      const params = {
        name,
        ...(args && { arguments: args }),
        ...(cursor != null && { cursor }),
        ...(maxAgeMs !== undefined && { maxAgeMs }),
      }
      const key = pushKey(principal, params)

      // The other delivery ends only once this one runs, so no event falls between the two.
      if (chosen === 'push' && push) {
        const expiresAt = authInfo?.expiresAt
        await push.start(key, {
          pipe,
          params,
          expiresAt,
          deliver: (event) => box.deliver(principal, event),
        })
        await webhooks?.stop(pipe, principal, params)
        const refreshBefore =
          expiresAt === undefined ? null : new Date(expiresAt * 1000).toISOString()
        return { name, delivery: chosen, refreshBefore }
      }
      if (chosen === 'webhook' && webhooks) {
        const { refreshBefore } = await webhooks.start(pipe, principal, params)
        await push?.stop(key)
        return { name, delivery: chosen, refreshBefore }
      }
      throw new Error(`This bridge does not deliver by ${String(chosen)}`)
    },

    async unsubscribe(
      { principal, pipe }: Caller,
      { name, arguments: args }: SubscriptionTarget,
    ): Promise<void> {
      const target = { name, ...(args && { arguments: args }) }
      const stopped = [
        await push?.stop(pushKey(principal, target)),
        await webhooks?.stop(pipe, principal, target),
      ]
      if (!stopped.includes(true)) {
        throw new Error(`Not subscribed to ${name} with these arguments`)
      }
    },

    async close(): Promise<void> {
      webhooks?.close()
      await push?.close()
    },
  }
}
