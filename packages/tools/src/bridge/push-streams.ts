import type { EventPipe, PushParams, PushSubscription } from '@mcp-events-bridge/pipe'
import type { EventOccurrence } from '@modelcontextprotocol/client/ext/events'

interface Running {
  stream?: PushSubscription
  /** Where the next stream goes on from. */
  cursor?: string | null | undefined
  done?: Promise<void>
}

export interface PushStart {
  pipe: Pick<EventPipe, 'push'>
  params: PushParams
  /** When the caller's credentials end, in seconds since the epoch, as in `AuthInfo`. */
  expiresAt: number | undefined
  deliver: (event: EventOccurrence) => Promise<void>
}

/** The push streams this process holds open, at most one per key. */
export interface PushStreams {
  /** Opens a stream in place of the key's current one, and goes on from where that one was. */
  start(key: string, options: PushStart): Promise<void>
  /** Ends the key's stream. False when there is none. */
  stop(key: string): Promise<boolean>
  /** Ends every stream and waits for the event each one is delivering. */
  close(): Promise<void>
}

export function createPushStreams(onError: (error: Error) => void): PushStreams {
  // A stream is current while the map holds it. Taking it out is what ends it.
  const streams = new Map<string, Running>()

  async function end(key: string): Promise<Running | undefined> {
    const running = streams.get(key)
    streams.delete(key)
    // Still opening when undefined. start() then cancels it.
    await running?.stream?.cancel()
    return running
  }

  async function start(
    key: string,
    { pipe, params, expiresAt, deliver }: PushStart,
  ): Promise<void> {
    const running: Running = {}
    const isCurrent = () => streams.get(key) === running
    const ending = end(key)
    streams.set(key, running)

    let stream: PushSubscription
    try {
      const previous = await ending
      stream = await pipe.push({
        ...params,
        cursor: params.cursor ?? previous?.cursor ?? null,
        onGap: () => onError(new Error(`Some ${params.name} events may have been missed`)),
      })
    } catch (error) {
      if (isCurrent()) streams.delete(key)
      throw error
    }
    if (!isCurrent()) {
      await stream.cancel()
      throw new Error('The subscription was replaced or cancelled while it was being made')
    }
    running.stream = stream
    running.cursor = stream.cursor
    running.done = consume()

    async function consume(): Promise<void> {
      try {
        for await (const event of stream) {
          // Leaving the loop closes the stream.
          if (!isCurrent() || isPast(expiresAt)) break
          running.cursor = event.cursor
          await deliver(event).catch(onError)
        }
      } catch (error) {
        onError(error as Error)
      } finally {
        if (isCurrent()) streams.delete(key)
      }
    }
  }

  return {
    start,
    stop: async (key) => (await end(key)) !== undefined,
    async close() {
      await Promise.all(Array.from(streams.keys(), async (key) => (await end(key))?.done))
    },
  }
}

function isPast(seconds: number | undefined): boolean {
  return seconds !== undefined && seconds * 1000 <= Date.now()
}
