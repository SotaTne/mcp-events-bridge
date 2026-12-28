import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import {
  EventsExtension,
  InMemoryWebhookSubscriptionStore,
  type WebhookSendRequest,
} from '@modelcontextprotocol/server/ext/events'
import { createEventPipe } from '@mcp-events-polyfill/pipe'
import { createEventsBridge } from '@mcp-events-polyfill/tools'
import { z } from 'zod/v4'

export const authOf = (user: string): AuthInfo => ({ clientId: user, token: user, scopes: [] })

/** What outlives a process, and what the tests look at. */
function createShared() {
  return {
    webhookStore: new InMemoryWebhookSubscriptionStore(),
    stored: new Map(),
    /** Whom the bridge told of which event. */
    notified: [] as { id: string; principal: string }[],
    /** Every webhook the server sent, those that verify a URL included. */
    sent: [] as WebhookSendRequest[],
  }
}

/** A todo server with a bridge to it. With the `shared` of another, it is one more process of it. */
export function startServer({
  mode = 'webhook',
  shared = createShared(),
}: { mode?: 'push' | 'webhook'; shared?: ReturnType<typeof createShared> } = {}) {
  const { webhookStore, stored, notified, sent } = shared
  const bridge = createEventsBridge({
    modes: [mode] as ['webhook'], // The options are those of both modes, so either will do.
    fetch: (request, authInfo) => mcpHandler.fetch(request, { authInfo }),
    webhookMasterSecret: 'a-master-secret-of-32-characters',
    principalOf: (authInfo) => authInfo?.clientId,
    store: {
      put: async (id, event) => void stored.set(id, event),
      get: async (id) => stored.get(id) ?? null,
    },
    notify: ({ id }, { principal }) => void notified.push({ id, principal }),
  })
  const send = mode === 'webhook' ? bridge.createWebhookSender() : undefined
  const events = new EventsExtension({
    getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
    ...(send && {
      webhookStore,
      webhookTtlMs: 600_000,
      webhookSender(request: WebhookSendRequest) {
        sent.push(request)
        return send(request)
      },
    }),
  })
  const created = events.registerEvent('todo.created', {
    emitOnly: true,
    // As the SDK advises for processes that come and go.
    replay: false,
    inputSchema: z.object({ project: z.string() }),
    payloadSchema: z.object({ title: z.string() }),
  })
  const mcpHandler = createMcpHandler(
    () => new McpServer({ name: 'todo', version: '1' }, { extensions: [events] }),
  )
  return {
    shared,
    bridge,
    notified,
    sent,
    /** Delivers a webhook, as if the server had sent it. */
    send,
    /** Asks the server itself, as any user can, with no bridge in between. */
    askDirectlyAs: (user: string) =>
      createEventPipe({
        fetch: (request) => mcpHandler.fetch(request, { authInfo: authOf(user) }),
        onError: console.error,
      }),
    /** Creates a todo. Every webhook for it has arrived by then. */
    async create(title: string) {
      await created.emit({ data: { title } })
      await events.settled()
    },
  }
}
