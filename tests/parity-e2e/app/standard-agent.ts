import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import {
  EventsClientExtension,
  type EventSubscription,
} from '@modelcontextprotocol/client/ext/events'
import { vi } from 'vitest'
import { authOf, type Agent, type AgentOptions, type TodoEvent } from './agent'
import { PROJECT, type TodoServer } from './server'

/** An agent whose client supports MCP Events, as the SDK does it. */
export async function connectStandardAgent(
  server: TodoServer,
  user = 'alice',
  options?: AgentOptions,
): Promise<Agent> {
  let authInfo = authOf(user, options)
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
  let missed = 0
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
      const subscription = await events.subscribe({
        name,
        arguments: { project },
        delivery: server.mode,
        onGap: () => void (missed += 1),
        ...position,
      })
      subscriptions.set(name, subscription)
      void receive(subscription)
    },
    unsubscribe: async (name) => subscriptions.get(name)?.cancel(),
    signInAgain: (newOptions) => void (authInfo = authOf(user, newOptions)),
    /** The client does so by itself, so there is only to wait for it. */
    async renew() {
      if (server.mode !== 'webhook') return
      const count = () => server.requestCount('events/subscribe')
      const before = count()
      await vi.waitUntil(() => count() > before, { timeout: 5000 })
    },
    events: async () => received,
    missed: () => missed,
    ended: () => ended,
  }
}
