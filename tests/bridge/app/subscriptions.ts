import { createMemoryStore, formatEventRef } from '@mcp-events-bridge/core'
import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import {
  EventsError,
  EventsExtension,
  InMemoryWebhookSubscriptionStore,
} from '@modelcontextprotocol/server/ext/events'
import {
  createEventsBridge,
  createWebhookInbox,
  createWebhookSender,
  type OnPublish,
  type SubscriptionDelivery,
} from '@mcp-events-bridge/tools'
import { z } from 'zod/v4'

export type Modes = readonly [SubscriptionDelivery, ...SubscriptionDelivery[]]

const principalOf = (authInfo: AuthInfo | undefined) => authInfo?.clientId || null

/** What outlives a process: the stored events and the server's webhook subscriptions. */
export function createShared() {
  return { store: createMemoryStore(), webhookStore: new InMemoryWebhookSubscriptionStore() }
}

/** One process with a server, the bridge and a user interface that shows notifications. */
export function createProcess(
  modes: Modes,
  {
    shared = createShared(),
    onPublish,
  }: { shared?: ReturnType<typeof createShared>; onPublish?: OnPublish } = {},
) {
  const inbox = createWebhookInbox()
  const send = createWebhookSender({ inbox })
  const urls = new Set<string>()
  const events = new EventsExtension({
    getPrincipal: (ctx) => principalOf(ctx.http?.authInfo),
    webhookSender(request) {
      urls.add(request.url)
      return send(request)
    },
    webhookStore: shared.webhookStore,
    webhookTtlMs: 60_000,
    webhookRetryDelaysMs: [1],
  })
  const todo = events.registerEvent('todo.created', {
    emitOnly: true,
    inputSchema: z.object({ project: z.string(), label: z.string().optional() }),
    payloadSchema: z.object({ owner: z.string(), title: z.string() }),
    match: (ctx, event) => ctx.principal === event.data.owner,
  })
  events.registerEvent('push.only', {
    emitOnly: true,
    delivery: { webhook: false },
    payloadSchema: z.object({}),
  })

  const handler = createMcpHandler(
    () => new McpServer({ name: 'todo', version: '1' }, { extensions: [events] }),
  )
  const notifications: { principal: string; id: string; text: string }[] = []
  const errors: Error[] = []
  const bridge = createEventsBridge({
    // Typed as both, so that every test can run with either.
    modes: modes as readonly ['push', 'webhook'],
    fetch: (request, authInfo) => handler.fetch(request, { authInfo }),
    principalOf,
    store: shared.store,
    async onPublish(ref, to) {
      await onPublish?.(ref, to)
      notifications.push({ ...to, id: ref.id, text: formatEventRef(ref) })
    },
    webhook: { inbox, masterSecret: 'a-master-secret-of-32-characters' },
    onError: (error) => errors.push(error),
  })

  return {
    bridge,
    notifications,
    errors,
    /** Every callback URL the server has sent to. */
    urls,
    /** Creates a todo for the owner and lets every delivery finish. */
    async createTodo(owner: string, title: string) {
      await todo.emit({ data: { owner, title } })
      await events.settled()
      // Push consumers run on their own. Two turns of the event loop are plenty in process.
      for (let i = 0; i < 2; i++) await new Promise((resolve) => setTimeout(resolve, 5))
    },
    /** The server withdraws every subscription to the event type. */
    async terminate() {
      await todo.terminate(new EventsError('forbidden', 'revoked'))
      await events.settled()
      await new Promise((resolve) => setTimeout(resolve, 5))
    },
    /** The titles the user was told about, read the way an agent reads them. */
    async titlesOf(user: string, authInfo: AuthInfo) {
      const mine = notifications.filter(({ principal }) => principal === user)
      const stored = await Promise.all(mine.map(({ id }) => bridge.fetch(id, authInfo)))
      return stored.map((event) => (event?.data as { title: string } | undefined)?.title)
    },
  }
}
