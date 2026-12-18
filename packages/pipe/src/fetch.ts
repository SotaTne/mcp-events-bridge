import type { Bridge, EventRef } from '@mcp-events-bridge/core'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { createSubscribe, SubscriptionParams } from './subscription'
import type { WebhookReceiver } from './webhook'

type Subscribe = ReturnType<typeof createSubscribe>
type Stream = Awaited<ReturnType<Subscribe>>

export interface FetchOptions {
  bridge: Pick<Bridge, 'publish'>
  onPublish(ref: EventRef): void | Promise<void>
  webhook?: WebhookReceiver
  signal?: AbortSignal
}

export function createFetchSubscription(subscribe: Subscribe, onError: (error: Error) => void) {
  function report(error: unknown) {
    onError(error instanceof Error ? error : new Error('Event delivery failed', { cause: error }))
  }

  return async function subscribeForFetch(
    params: SubscriptionParams,
    auth: AuthInfo,
    options: FetchOptions,
  ) {
    const { name } = params
    const stream = await subscribe(params, auth, options.signal, options.webhook)
    let cancelled = false
    const stopped = () => cancelled || options.signal?.aborted === true

    return {
      done: consume(stream, name, options, stopped, report).catch(report),
      cancel() {
        cancelled = true
        return stream.cancel()
      },
    }
  }
}

async function consume(
  stream: Stream,
  name: string,
  { bridge, onPublish }: FetchOptions,
  stopped: () => boolean,
  report: (error: unknown) => void,
) {
  for await (const { data, eventId, timestamp } of stream) {
    if (stopped()) break
    try {
      const ref = await bridge.publish({ name, data, eventId, timestamp })
      // Cancellation can arrive while the store is writing.
      if (stopped()) break
      await onPublish(ref)
    } catch (error) {
      report(error)
    }
  }
}
