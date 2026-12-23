import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import { EventsError, EventsExtension } from '@modelcontextprotocol/server/ext/events'
import {
  createEventsBridge,
  type SubscriptionEnd,
  type SubscriptionOptions,
} from '@mcp-events-bridge/tools'
import { z } from 'zod/v4'

const principalOf = (authInfo: AuthInfo | undefined) => authInfo?.clientId

/** A server, a push bridge to it, and records of everything the bridge tells the app. */
export function createPushApp(options: Partial<SubscriptionOptions> = {}) {
  const events = new EventsExtension({
    getPrincipal: (ctx) => principalOf(ctx.http?.authInfo) ?? null,
  })
  const open = new Set<string>()
  const todo = events.registerEvent('todo.created', {
    emitOnly: true,
    inputSchema: z.object({ project: z.string(), label: z.string().optional() }),
    payloadSchema: z.object({ owner: z.string(), title: z.string() }),
    match: (ctx, event) => ctx.principal === event.data.owner,
    onSubscribe: ({ subscriptionId }) => void open.add(subscriptionId),
    onUnsubscribe: ({ subscriptionId }) => void open.delete(subscriptionId),
  })
  const handler = createMcpHandler(
    () => new McpServer({ name: 'todo', version: '1' }, { extensions: [events] }),
  )

  let connection = new AbortController()
  const requests: Request[] = []
  const published: { id: string; principal: string }[] = []
  const ends: SubscriptionEnd[] = []
  const errors: Error[] = []
  const bridge = createEventsBridge({
    modes: ['push'],
    async fetch(request, authInfo) {
      requests.push(request)
      const response = await handler.fetch(request, { authInfo })
      const body = response.body?.pipeThrough(new TransformStream(), { signal: connection.signal })
      return new Response(body, response)
    },
    principalOf,
    onPublish(ref, { principal }) {
      published.push({ id: ref.id, principal })
    },
    onSubscriptionEnd: (end) => void ends.push(end),
    onError: (error) => errors.push(error),
    ...options,
  })

  return {
    bridge,
    published,
    ends,
    errors,
    /** The subscriptions open on the server. */
    open,
    /** Every request that reached the server. */
    requests,
    emit: (owner: string, title: string) => todo.emit({ data: { owner, title } }),
    terminate: () => todo.terminate(new EventsError('forbidden', 'revoked')),
    /** Breaks every open connection. New ones work. */
    disconnect() {
      connection.abort()
      connection = new AbortController()
    },
    /** What the user was told about, read the way an agent reads it. */
    async titlesOf(authInfo: AuthInfo) {
      const mine = published.filter(({ principal }) => principal === authInfo.clientId)
      const stored = await Promise.all(mine.map(({ id }) => bridge.fetch(id, authInfo)))
      return stored.map((event) => (event?.data as { title: string }).title)
    },
  }
}
