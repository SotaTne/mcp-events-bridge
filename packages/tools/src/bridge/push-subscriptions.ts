import { createEventPipe, type PushSubscription } from '@mcp-events-bridge/pipe'
import type { EventOccurrence } from '@modelcontextprotocol/client/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import { subscriptionKey } from './subscription-key'
import type { SubscribeParams, SubscriptionEnd, SubscriptionTarget } from './types'

interface PushSubscriptionsOptions {
  fetch: (request: Request, authInfo: AuthInfo | undefined) => Promise<Response>
  deliver: (principal: string, event: EventOccurrence) => Promise<void>
  reportEnd: (end: SubscriptionEnd) => void
  onError: (error: Error) => void
}

type Ending = Pick<SubscriptionEnd, 'reason' | 'error'>

interface Running {
  end(ending: Ending): Promise<void>
  /** Missing while it is being opened. */
  stream?: PushSubscription
  /** Where a stream that replaces this one goes on from. */
  cursor: string | null | undefined
}

/** The push streams this process holds open, one per principal, event type and arguments. */
export function createPushSubscriptions({
  fetch,
  deliver,
  reportEnd,
  onError,
}: PushSubscriptionsOptions) {
  // A subscription lasts while the map holds it.
  const subscriptions = new Map<string, Running>()

  async function subscribe(
    principal: string,
    params: SubscribeParams,
    authInfo: AuthInfo | undefined,
  ): Promise<void> {
    const target = { name: params.name, arguments: params.arguments }
    const key = subscriptionKey(principal, target)
    const previous = subscriptions.get(key)
    // Until then there is no end to report: the caller learns that the start failed.
    let started = previous !== undefined
    const running: Running = {
      cursor: params.cursor ?? previous?.cursor ?? null,
      async end(ending) {
        if (!isCurrent()) return
        subscriptions.delete(key)
        if (started) reportEnd({ principal, ...target, ...ending })
        await running.stream?.cancel().catch(onError)
      },
    }
    const isCurrent = () => subscriptions.get(key) === running
    const isExpired = () =>
      authInfo?.expiresAt !== undefined && authInfo.expiresAt * 1000 <= Date.now()

    const pipe = createEventPipe({
      async fetch(request) {
        // Pipe reopens a dropped stream by itself, and would retry these credentials forever.
        if (isExpired()) {
          void running.end({ reason: 'expired' })
          throw new Error('The credentials have expired')
        }
        return fetch(request, authInfo)
      },
      onError,
    })

    subscriptions.set(key, running)
    let stream: PushSubscription
    try {
      await previous?.stream?.cancel()
      stream = await pipe.push({
        ...params,
        cursor: running.cursor,
        onGap: () => onError(new Error(`Some ${params.name} events may have been missed`)),
      })
    } catch (error) {
      void running.end({ reason: 'terminated', error: error as Error })
      throw error
    }
    if (!isCurrent()) {
      await stream.cancel()
      throw new Error('The subscription was replaced or ended while it was being made')
    }
    started = true
    running.stream = stream
    running.cursor = stream.cursor
    void consume(stream)

    async function consume(events: PushSubscription): Promise<void> {
      try {
        for await (const event of events) {
          if (isExpired()) void running.end({ reason: 'expired' })
          if (!isCurrent()) return
          running.cursor = event.cursor
          await deliver(principal, event).catch(onError)
        }
      } catch (error) {
        void running.end({ reason: 'terminated', error: error as Error })
      }
    }
  }

  /** False when there is no such subscription. */
  async function unsubscribe(principal: string, target: SubscriptionTarget): Promise<boolean> {
    const running = subscriptions.get(subscriptionKey(principal, target))
    if (!running) return false
    await running.end({ reason: 'unsubscribed' })
    return true
  }

  return { subscribe, unsubscribe }
}
