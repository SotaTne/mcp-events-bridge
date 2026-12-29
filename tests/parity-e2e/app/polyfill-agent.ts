import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import {
  authOf,
  type Agent,
  type SubscribeOptions,
  type SubscriptionTarget,
  type TodoEvent,
} from './agent'
import { PROJECT, type TodoServer } from './server'

interface PolledPage {
  events: { name: string; eventId: string; data: { title: string }; _meta?: unknown }[]
  cursor: string | null
  hasMore?: boolean
  truncated?: boolean
}

/** An agent that knows nothing of MCP Events. It is told of an ID and calls tools. */
export async function connectPolyfillAgent(server: TodoServer, user = 'alice'): Promise<Agent> {
  let authInfo = authOf(user)
  const client = new Client({ name: user, version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL('https://todo.example/mcp'), {
      fetch: (url, init) => server.fetch(new Request(url, init), authInfo),
    }),
  )

  async function callTool<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const { isError, content, structuredContent } = await client.callTool({ name, arguments: args })
    if (isError) throw new Error((content as { text: string }[])[0]!.text)
    return structuredContent as T
  }

  const received: TodoEvent[] = []
  const toEvent = ({ name, eventId, data, _meta }: PolledPage['events'][number]): TodoEvent => ({
    name,
    eventId,
    title: data.title,
    ...(_meta !== undefined && { _meta }),
  })
  const targets = new Map<string, SubscriptionTarget>()

  /** Polls each event type until nothing is left, as the tool's description says to. */
  function createPolling() {
    const positions = new Map<string, { cursor: string | null; maxAgeMs?: number }>()
    const gaps: SubscriptionTarget[] = []
    let refused: string | undefined

    async function pollAll(name: string) {
      const { cursor, ...age } = positions.get(name)!
      const args = { ...targets.get(name)!, ...age, ...(cursor !== null && { cursor }) }
      const page = await callTool<PolledPage>('events_poll', args).catch((error: Error) => {
        refused = error.message
        throw error
      })
      refused = undefined
      received.push(...page.events.map(toEvent))
      if (page.truncated) gaps.push(targets.get(name)!)
      positions.set(name, { cursor: page.cursor, ...age })
      if (page.hasMore) await pollAll(name)
    }

    return {
      async subscribe(name: string, { cursor, maxAgeMs }: SubscribeOptions) {
        positions.set(name, { cursor: cursor ?? null, ...(maxAgeMs !== undefined && { maxAgeMs }) })
        await pollAll(name)
      },
      unsubscribe: async (name: string) => void positions.delete(name),
      renew: async () => {},
      async events() {
        for (const name of positions.keys()) await pollAll(name)
        return received
      },
      gaps: () => gaps,
      /** There is nothing to end. The agent learns it from a poll that is refused. */
      ended: () => refused,
    }
  }

  /** Subscribes, and reads what each notification refers to. */
  function createSubscribing() {
    let read = 0
    return {
      async subscribe(name: string, { cursor, maxAgeMs }: SubscribeOptions) {
        // The tool takes no position. The application on the server can give one.
        if (cursor !== undefined) {
          await server.bridge().subscribe({ ...targets.get(name)!, cursor, maxAgeMs }, authInfo)
        } else await callTool('events_subscribe', targets.get(name)!)
      },
      async unsubscribe(name: string) {
        await callTool('events_unsubscribe', targets.get(name)!)
      },
      async renew() {
        for (const target of targets.values()) await callTool('events_subscribe', target)
      },
      async events() {
        const mine = server.told.notified.filter(({ principal }) => principal === user)
        for (; read < mine.length; read += 1) {
          received.push(toEvent(await callTool('events_read_by_id', { id: mine[read]!.id })))
        }
        return received
      },
      gaps: () =>
        server.told.gaps
          .filter(({ principal }) => principal === user)
          .map(({ name, arguments: args }) => ({ name, arguments: args }) as SubscriptionTarget),
      ended() {
        const end = server.told.ends.find(({ principal }) => principal === user)
        return end && (end.error?.message ?? end.reason)
      },
    }
  }

  const receiving = server.mode === 'poll' ? createPolling() : createSubscribing()
  return {
    ...receiving,
    signInAgain: (expiresInMs) => void (authInfo = authOf(user, expiresInMs)),
    async list() {
      return (await callTool<{ events: Awaited<ReturnType<Agent['list']>> }>('events_list', {}))
        .events
    },
    async subscribe(name, { project = PROJECT, ...position } = {}) {
      targets.set(name, { name, arguments: { project } })
      await receiving.subscribe(name, position)
    },
  }
}
