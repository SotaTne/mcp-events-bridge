import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import {
  EventsClientExtension,
  type EventSubscription,
} from '@modelcontextprotocol/client/ext/events'
import { vi } from 'vitest'
import { authOf, type Agent, type SubscriptionTarget, type TodoEvent } from './agent'
import { PROJECT, type TodoServer } from './server'

/** An agent whose client supports MCP Events, as the SDK does it. */
export async function connectStandardAgent(server: TodoServer, user = 'alice'): Promise<Agent> {
  let authInfo = authOf(user)
  const origin = `https://${user}.example`
  const events = new EventsClientExtension({
    pollIntervalFloorMs: 20,
    ...(server.mode === 'webhook' && { webhook: { url: `${origin}/hooks` } }),
  })
  server.receivers.set(origin, events.createWebhookHandler())
  const client = new Client(
    { name: user, version: '1' },
    { versionNegotiation: { mode: 'auto' }, extensions: [events] },
  )
  client.onerror = () => {}
  await client.connect(
    new StreamableHTTPClientTransport(new URL('https://todo.example/mcp'), {
      fetch: (url, init) => server.fetch(new Request(url, init), authInfo),
      authProvider: { token: async () => user },
    }),
  )

  const received: TodoEvent[] = []
  const subscriptions = new Map<string, EventSubscription>()
  const gaps: SubscriptionTarget[] = []
  let ended: string | undefined

  async function receive(subscription: EventSubscription) {
    try {
      for await (const { name, eventId, data, _meta } of subscription) {
        received.push({ name, eventId, title: data.title as string, ...(_meta && { _meta }) })
      }
    } catch (error) {
      ended = (error as Error).message
    }
  }

  return {
    async list() {
      return (await events.list()).events
    },
    async subscribe(name, { project = PROJECT, ...position } = {}) {
      const target = { name, arguments: { project } }
      const subscription = await events.subscribe({
        ...target,
        delivery: server.mode,
        onGap: () => void gaps.push(target),
        ...position,
      })
      subscriptions.set(name, subscription)
      void receive(subscription)
    },
    unsubscribe: async (name) => subscriptions.get(name)?.cancel(),
    signInAgain: (expiresInMs) => void (authInfo = authOf(user, expiresInMs)),
    /** The client does so by itself, so there is only to wait for it. */
    async renew() {
      if (server.mode !== 'webhook') return
      const count = () => server.requestCount('events/subscribe')
      const before = count()
      await vi.waitUntil(() => count() > before, { timeout: 5000 })
    },
    events: async () => received,
    gaps: () => gaps,
    ended: () => ended,
  }
}
