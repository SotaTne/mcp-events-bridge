import type { Bridge, EventRef } from '@mcp-events-bridge/core'
import type { createSubscribe } from './subscription'
import type { WebhookReceiver } from './webhook'

type Subscribe = ReturnType<typeof createSubscribe>

export function createFetchSubscription(subscribe: Subscribe, onError: (error: Error) => void) {
  return async function subscribeForFetch(
    params: Parameters<Subscribe>[0],
    auth: Parameters<Subscribe>[1],
    options: {
      bridge: Pick<Bridge, 'publish'>
      onPublish(ref: EventRef): void | Promise<void>
      webhook?: WebhookReceiver
      signal?: AbortSignal
    },
  ) {
    const { name } = params
    const stream = await subscribe(params, auth, options.signal, options.webhook)
    let cancelled = false
    const stopped = () => cancelled || options.signal?.aborted
    function report(error: unknown) {
      onError(error instanceof Error ? error : new Error('Event delivery failed', { cause: error }))
    }
    async function consume() {
      for await (const event of stream) {
        if (stopped()) break
        try {
          const ref = await options.bridge.publish({
            name,
            data: event.data,
            eventId: event.eventId,
            timestamp: event.timestamp,
          })
          if (stopped()) break
          await options.onPublish(ref)
        } catch (error) {
          report(error)
        }
      }
    }
    return {
      cancel() {
        cancelled = true
        return stream.cancel()
      },
      done: consume().catch(report),
    }
  }
}
