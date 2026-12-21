import type { EventSubscription, SubscribeOptions } from '@modelcontextprotocol/client/ext/events'
import type { Connection } from './connection'

export type PushParams = Omit<SubscribeOptions, 'delivery'>
export type PushSubscription = Pick<
  EventSubscription,
  'cursor' | 'cancel' | typeof Symbol.asyncIterator
>

/** Opens a push stream on its own connection, which closes when the stream ends. */
export async function push(
  connection: Connection,
  params: PushParams,
  { signal, onError }: { signal?: AbortSignal; onError: (error: Error) => void },
): Promise<PushSubscription> {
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
