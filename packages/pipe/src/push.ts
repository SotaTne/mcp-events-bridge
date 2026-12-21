import type { Connection } from './connection'
import type { PushParams, PushSubscription } from './event-pipe'

/** Opens a push stream on the given connection, which closes when the stream ends. */
export async function push(
  connection: Connection,
  params: PushParams,
  { signal, onError }: { signal?: AbortSignal; onError: (error: Error) => void },
): Promise<PushSubscription> {
  function close(): Promise<void> {
    signal?.removeEventListener('abort', abort)
    return connection.close()
  }
  function abort(): void {
    void close().catch(onError)
  }

  try {
    signal?.addEventListener('abort', abort, { once: true })
    const stream = await connection.events.subscribe({ ...params, delivery: 'push' })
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
