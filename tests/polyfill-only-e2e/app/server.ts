import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import {
  EventsExtension,
  InMemoryWebhookSubscriptionStore,
  type WebhookSendRequest,
  type WebhookSubscriptionStore,
} from '@modelcontextprotocol/server/ext/events'
import { createEventPipe } from '@mcp-events-polyfill/pipe'
import {
  createEventsBridge,
  type BridgeEventStore,
  type ConnectorMessage,
  type Recipient,
} from '@mcp-events-polyfill/tools'
import { z } from 'zod/v4'

export const authOf = (user: string): AuthInfo => ({ clientId: user, token: user, scopes: [] })

interface Options {
  mode?: 'push' | 'webhook'
  masterSecret?: string
  /** A user whose agent never answers. */
  silent?: string
  maxSubscriptions?: number
  /** What outlives a process. Processes given the same are one server. */
  stores?: { webhookStore: WebhookSubscriptionStore; store?: BridgeEventStore }
}

/** A todo server with a bridge to it. */
export function startServer({
  mode = 'webhook',
  masterSecret = 'a-master-secret-of-32-characters',
  silent,
  maxSubscriptions,
  stores = { webhookStore: new InMemoryWebhookSubscriptionStore() },
}: Options = {}) {
  /** Whom the bridge told of which event. */
  const notified: (Recipient & ConnectorMessage)[] = []
  /** Every webhook the server sent, those that verify a URL included. */
  const sent: WebhookSendRequest[] = []
  /** Every request the bridge made to the server. */
  const asked: Request[] = []
  const bridge = createEventsBridge({
    modes: [mode] as ['webhook'], // The options are those of both modes, so either will do.
    async fetch(request, authInfo) {
      asked.push(request.clone())
      return mcpHandler.fetch(request, { authInfo })
    },
    webhookMasterSecret: masterSecret,
    principalOf: (authInfo) => authInfo?.clientId,
    ...stores,
    destinationOf: ({ _meta }) => _meta?.thread as string | undefined,
    createConnector: (recipient) => ({
      async sendMessage(message) {
        if (recipient.principal === silent) await new Promise(() => {})
        notified.push({ ...recipient, ...message })
      },
    }),
  })
  const send = mode === 'webhook' ? bridge.createWebhookSender() : undefined
  const events = new EventsExtension({
    getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
    ...(maxSubscriptions && { maxSubscriptions }),
    ...(send && {
      webhookStore: stores.webhookStore,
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
    bridge,
    notified,
    sent,
    asked,
    /** Sends the server any HTTP request, as any user can. */
    sendRequestAs: (user: string, request: Request) =>
      mcpHandler.fetch(request, { authInfo: authOf(user) }),
    /** Delivers a webhook, as if the server had sent it. */
    send,
    /** Asks the server itself, as any user can, with no bridge in between. */
    askDirectlyAs: (user: string) =>
      createEventPipe({
        fetch: (request) => mcpHandler.fetch(request, { authInfo: authOf(user) }),
        onError: console.error,
      }),
    /** Creates a todo. Every webhook for it has arrived by then. */
    async create(title: string, { eventId }: { eventId?: string } = {}) {
      await created.emit({ data: { title }, ...(eventId && { eventId }) })
      await events.settled()
    },
  }
}
