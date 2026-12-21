import type { EventSubscription, SubscribeOptions } from '@modelcontextprotocol/client/ext/events'
import type { Connections } from './connection'

export type PushParams = Omit<SubscribeOptions, 'delivery'>
export type PushSubscription = Pick<
  EventSubscription,
  'cursor' | 'cancel' | typeof Symbol.asyncIterator
>
type Push = (params: PushParams, signal?: AbortSignal) => Promise<PushSubscription>

export function createPush(open: Connections['open'], onError: (error: Error) => void): Push {
  return async function push(params: PushParams, signal?: AbortSignal): Promise<PushSubscription> {
    signal?.throwIfAborted()
    const connection = open()
    let closing: Promise<void> | undefined
    function close(): Promise<void> {
      signal?.removeEventListener('abort', abort)
      return (closing ??= connection.close())
    }
    function abort(): void {
      void close().catch(onError)
    }
    try {
      signal?.addEventListener('abort', abort, { once: true })
      await connection.connect()
      const stream = await connection.receiver.subscribe({ ...params, delivery: 'push' })
      signal?.throwIfAborted()
      return {
        get cursor(): PushSubscription['cursor'] {
          return stream.cursor
        },
        async cancel(): Promise<void> {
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
