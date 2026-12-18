import { createBridge, type EventStore, type EventRef } from '@mcp-events-bridge/core'
import type { createEventPipe } from '@mcp-events-bridge/pipe'
import { expired, type Caller } from './caller'

type Target = { name: string; arguments?: Record<string, unknown> | undefined }

function keyOf(principal: string, input: Target) {
  return JSON.stringify([principal, input.name, input.arguments ?? {}], (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((k) => [k, value[k]]),
        )
      : value,
  )
}

export function createSubscriptions(
  pipe: Pick<ReturnType<typeof createEventPipe>, 'subscribe'>,
  store: EventStore,
  notify: (ref: EventRef, context: { principal: string }) => void | Promise<void>,
  onError: (error: unknown) => void,
) {
  type Subscription = Awaited<ReturnType<typeof pipe.subscribe>>
  const active = new Map<string, { ready: Promise<string>; stop: () => Promise<void> }>()

  function scoped(principal: string) {
    const prefix = JSON.stringify(principal) + ':'
    return createBridge({
      toolName: 'events_fetch',
      store: {
        put: (id, event) => store.put(prefix + id, event),
        get: (id) => store.get(prefix + id),
      },
    })
  }

  function subscribe(
    { principal, auth }: Caller,
    input: Target & { cursor?: string; maxAgeMs?: number },
  ) {
    const key = keyOf(principal, input)
    const existing = active.get(key)
    if (existing) return existing.ready
    const controller = new AbortController()
    const id = crypto.randomUUID()
    let subscription: Subscription | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopping: Promise<void> | undefined
    function stop() {
      stopping ??= Promise.resolve().then(async () => {
        clearTimeout(timer)
        try {
          if (subscription) await subscription.cancel()
          else controller.abort()
        } finally {
          active.delete(key)
        }
      })
      return stopping
    }
    function checkExpiry() {
      if (auth.expiresAt === undefined || stopping) return
      const remaining = auth.expiresAt * 1000 - Date.now()
      if (remaining <= 0) void stop().catch(onError)
      else timer = setTimeout(checkExpiry, Math.min(remaining, 2147483647))
    }
    async function consume(stream: Subscription) {
      const bridge = scoped(principal)
      try {
        for await (const event of stream) {
          if (stopping || expired(auth)) break
          const ref = await bridge.publish({
            name: input.name,
            data: event.data,
            eventId: event.eventId,
            timestamp: event.timestamp,
          })
          if (stopping || expired(auth)) break
          try {
            await notify(ref, { principal })
          } catch (error) {
            onError(error)
          }
        }
      } catch (error) {
        if (!stopping) onError(error)
      } finally {
        await stop()
      }
    }
    async function start() {
      try {
        subscription = await pipe.subscribe(
          {
            ...input,
            onGap: () => onError(new Error('Events may have been skipped')),
          },
          auth,
          controller.signal,
        )
        if (stopping || expired(auth)) throw new Error('Subscription cancelled')
        void consume(subscription).catch(onError)
        return id
      } catch (error) {
        await stop()
        throw error
      }
    }
    const ready = start()
    active.set(key, { ready, stop })
    checkExpiry()
    return ready
  }

  return {
    subscribe,
    async unsubscribe({ principal }: Caller, input: Target) {
      await active.get(keyOf(principal, input))?.stop()
      return { status: 'inactive' }
    },
    fetch: ({ principal }: Caller, id: string) => scoped(principal).fetch(id),
    async close() {
      await Promise.all([...active.values()].map((entry) => entry.stop()))
    },
  }
}
