import { createEventPipe, type PushSubscription } from '@mcp-events-bridge/pipe'
import type { EventOccurrence } from '@modelcontextprotocol/client/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import { subscriptionKey } from './subscription-key'
import type { SubscribeParams, SubscriptionTarget } from './types'

interface PushSubscriptionsOptions {
  fetch: (request: Request, authInfo: AuthInfo | undefined) => Promise<Response>
  deliver: (principal: string, event: EventOccurrence) => Promise<void>
  onError: (error: Error) => void
}

interface Running {
  end(): Promise<void>
  /** Missing while it is being opened. */
  stream?: PushSubscription
  /** Where a stream that replaces this one goes on from. */
  cursor: string | null | undefined
}

/** The push streams this process holds open, one per principal, event type and arguments. */
export function createPushSubscriptions({ fetch, deliver, onError }: PushSubscriptionsOptions) {
  // A subscription lasts while the map holds it.
  const subscriptions = new Map<string, Running>()

  async function subscribe(
    principal: string,
    params: SubscribeParams,
    authInfo: AuthInfo | undefined,
  ): Promise<void> {
    const key = subscriptionKey(principal, params)
    const previous = subscriptions.get(key)
    const running: Running = {
      cursor: params.cursor ?? previous?.cursor ?? null,
      async end() {
        if (!isCurrent()) return
        subscriptions.delete(key)
        await running.stream?.cancel().catch(onError)
      },
    }
    const isCurrent = () => subscriptions.get(key) === running

    const pipe = createEventPipe({ fetch: (request) => fetch(request, authInfo), onError })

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
      void running.end()
      throw error
    }
    if (!isCurrent()) {
      await stream.cancel()
      throw new Error('The subscription was replaced or ended while it was being made')
    }
    running.stream = stream
    running.cursor = stream.cursor
    void consume(stream)

    async function consume(events: PushSubscription): Promise<void> {
      try {
        for await (const event of events) {
          if (!isCurrent()) return
          running.cursor = event.cursor
          await deliver(principal, event).catch(onError)
        }
      } catch (error) {
        onError(error as Error)
        void running.end()
      }
    }
  }

  /** False when there is no such subscription. */
  async function unsubscribe(principal: string, target: SubscriptionTarget): Promise<boolean> {
    const running = subscriptions.get(subscriptionKey(principal, target))
    if (!running) return false
    await running.end()
    return true
  }

  return { subscribe, unsubscribe }
}
