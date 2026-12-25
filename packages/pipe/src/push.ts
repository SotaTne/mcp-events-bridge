import type { Connection } from './connection'
import type { PushParams, PushStream } from './types'

/** Opens a push stream on the given connection, which closes when the stream ends. */
export async function subscribePush(
  connection: Connection,
  params: PushParams,
  { signal, onError }: { signal?: AbortSignal; onError: (error: Error) => void },
): Promise<PushStream> {
  // The stream's outcome wins: a close failure goes to onError, once however often this runs.
  let closing: Promise<void> | undefined
  function close(): Promise<void> {
    signal?.removeEventListener('abort', close)
    return (closing ??= connection.close().catch(onError))
  }

  try {
    signal?.addEventListener('abort', close, { once: true })
    const stream = await connection.events.subscribe({ ...params, delivery: 'push' })
    signal?.throwIfAborted()
    return {
      get cursor(): PushStream['cursor'] {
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
