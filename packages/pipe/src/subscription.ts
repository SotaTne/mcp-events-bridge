import type { WebhookReceiver } from './webhook'
import type { SubscribeOptions } from '@modelcontextprotocol/client/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { Connections } from './connection'

export type SubscriptionParams = Omit<SubscribeOptions, 'delivery'>

export function createSubscribe({ open }: Connections, onError: (error: Error) => void) {
  return async function subscribe(
    params: SubscriptionParams,
    auth: AuthInfo,
    signal?: AbortSignal,
    webhook?: WebhookReceiver,
  ) {
    signal?.throwIfAborted()
    const pipe = open(auth, webhook)
    let closing: Promise<void> | undefined
    function close() {
      signal?.removeEventListener('abort', abort)
      return (closing ??= pipe.close())
    }
    function abort() {
      void close().catch(onError)
    }
    try {
      signal?.addEventListener('abort', abort, { once: true })
      await pipe.connect()
      const stream = await pipe.receiver.subscribe({
        ...params,
        delivery: webhook ? 'webhook' : 'push',
      })
      signal?.throwIfAborted()
      return {
        get cursor() {
          return stream.cursor
        },
        async cancel() {
          try {
            await stream.cancel()
          } finally {
            await close()
          }
        },
        async *[Symbol.asyncIterator]() {
          try {
            yield* stream
          } finally {
            await close()
          }
        },
      }
    } catch (error) {
      await close()
      throw error
    }
  }
}
