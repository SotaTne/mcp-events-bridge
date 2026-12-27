import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import {
  EventsError,
  EventsExtension,
  InMemoryWebhookSubscriptionStore,
  type WebhookSendRequest,
  type WebhookSender,
} from '@modelcontextprotocol/server/ext/events'
import {
  createEventsBridge,
  type SubscriptionEnd,
  type SubscriptionOptions,
  type WebhookOptions,
} from '@mcp-events-polyfill/tools'
import { z } from 'zod/v4'

const principalOf = (authInfo: AuthInfo | undefined) => authInfo?.clientId

/** What outlives a process: the server's subscriptions, the kept events, and what the app was told. */
export function createWebhookApp(options: Partial<SubscriptionOptions & WebhookOptions> = {}) {
  const webhookStore = new InMemoryWebhookSubscriptionStore()
  const kept = new Map()
  /** The titles of the todos completed so far. The server looks here, so nothing is lost with it. */
  const completed: string[] = []
  const store = {
    put: async (id: string, event: unknown) => void kept.set(id, event),
    get: async (id: string) => kept.get(id) ?? null,
  }
  const notified: { id: string; principal: string }[] = []
  const ends: SubscriptionEnd[] = []
  const errors: Error[] = []
  /** Every webhook the server sent, challenges included. */
  const sent: WebhookSendRequest[] = []

  /** A server and its bridge, made anew. It shares nothing in memory with the others. */
  function startProcess({ passthrough }: { passthrough?: WebhookSender } = {}) {
    let stopped = false
    const bridge = createEventsBridge({
      modes: ['webhook'],
      fetch: (request, authInfo) => mcpHandler.fetch(request, { authInfo }),
      webhookMasterSecret: 'a-master-secret-of-32-characters',
      principalOf,
      store,
      notify(ref, { principal }) {
        notified.push({ id: ref.id, principal })
      },
      onSubscriptionEnd: (end) => void ends.push(end),
      onError: (error) => errors.push(error),
      ...options,
    })
    const send = bridge.createWebhookSender({ passthrough })
    const events = new EventsExtension({
      getPrincipal: (ctx) => principalOf(ctx.http?.authInfo) ?? null,
      webhookTtlMs: 600_000,
      webhookStore,
      webhookRetryDelaysMs: [1],
      checkIntervalMs: 1,
      webhookSender(request) {
        sent.push(request)
        return send(request)
      },
    })
    const todo = events.registerEvent('todo.created', {
      emitOnly: true,
      replay: false,
      inputSchema: z.object({ project: z.string() }),
      payloadSchema: z.object({ owner: z.string(), title: z.string() }),
      match: (ctx, event) => ctx.principal === event.data.owner,
    })
    const completion = events.registerEvent('todo.completed', {
      payloadSchema: z.object({ title: z.string() }),
      check(_ctx, _args, cursor) {
        if (stopped) return new Promise(() => {})
        const from = cursor === null ? completed.length : Number(cursor)
        return {
          events: completed.slice(from).map((title) => ({
            eventId: title,
            timestamp: '2026-01-01T00:00:00Z',
            data: { title },
          })),
          cursor: String(completed.length),
          truncated: Number.isNaN(from),
        }
      },
    })
    const mcpHandler = createMcpHandler(
      () => new McpServer({ name: 'todo', version: '1' }, { extensions: [events] }),
    )
    return {
      bridge,
      send,
      /** Every delivery started so far is made. */
      settled: () => events.settled(),
      /** Something happens, and every delivery it causes is made. */
      async emit(owner: string, title: string) {
        await todo.emit({ data: { owner, title } })
        await events.settled()
      },
      /** Stops looking for completed todos. */
      stop: () => void (stopped = true),
      async terminate() {
        const revoked = new EventsError('forbidden', 'revoked')
        await Promise.all([todo.terminate(revoked), completion.terminate(revoked)])
        await events.settled()
      },
    }
  }

  return { startProcess, completed, kept, notified, ends, errors, sent }
}
