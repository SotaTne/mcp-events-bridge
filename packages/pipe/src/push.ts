import type { Connection } from './connection'
import type { PushParams, PushSubscription } from './event-pipe'

/** Opens a push stream on the given connection, which closes when the stream ends. */
export async function push(
  connection: Connection,
  params: PushParams,
  { signal, onError }: { signal?: AbortSignal; onError: (error: Error) => void },
): Promise<PushSubscription> {
  // The stream's outcome wins: a close failure goes to onError, once however often this runs.
  let closing: Promise<void> | undefined
  function close(): Promise<void> {
    signal?.removeEventListener('abort', abort)
    return (closing ??= connection.close().catch(onError))
  }
  function abort(): void {
    void close()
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
