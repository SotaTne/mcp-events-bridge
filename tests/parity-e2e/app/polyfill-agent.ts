import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { Recipient } from '@mcp-events-polyfill/tools'
import {
  authOf,
  type Agent,
  type SubscribeOptions,
  type SubscriptionTarget,
  type TodoEvent,
} from './agent'
import { PROJECT, THREAD, type TodoServer } from './server'

interface PolledPage {
  events: TodoEvent[]
  cursor: string | null
  hasMore?: boolean
  truncated?: boolean
}

/** An agent that knows nothing of MCP Events. It is told of an ID and calls tools. */
export async function connectPolyfillAgent(
  server: TodoServer,
  user = 'alice',
  thread = user,
): Promise<Agent> {
  const _meta = { [THREAD]: thread }
  let authInfo = authOf(user)
  const client = new Client({ name: user, version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL('https://todo.example/mcp'), {
      fetch: (url, init) => server.fetch(new Request(url, init), authInfo),
    }),
  )

  async function callTool<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const { isError, content, structuredContent } = await client.callTool({
      name,
      arguments: args,
      _meta,
    })
    if (isError) throw new Error((content as { text: string }[])[0]!.text)
    return structuredContent as T
  }

  const received: TodoEvent[] = []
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
      received.push(...page.events)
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
    const isMine = ({ principal, destination }: Recipient) =>
      principal === user && destination === thread
    return {
      async subscribe(name: string, { cursor, maxAgeMs }: SubscribeOptions) {
        // The tool takes no position. The application on the server can give one.
        if (cursor !== undefined) {
          const params = { ...targets.get(name)!, cursor, maxAgeMs }
          await server.bridge().subscribe(params, authInfo, _meta)
        } else await callTool('events_subscribe', targets.get(name)!)
      },
      async unsubscribe(name: string) {
        await callTool('events_unsubscribe', targets.get(name)!)
      },
      async renew() {
        for (const target of targets.values()) await callTool('events_subscribe', target)
      },
      async events() {
        const mine = server.told.notified.filter(isMine)
        for (; read < mine.length; read += 1) {
          // Two fields say how the bridge kept it.
          const {
            refId: _refId,
            receivedAt: _receivedAt,
            ...event
          } = await callTool<TodoEvent & { refId: string; receivedAt: string }>(
            'events_read_by_id',
            { id: mine[read]!.id },
          )
          received.push(event)
        }
        return received
      },
      gaps: () =>
        server.told.gaps
          .filter(isMine)
          .map(({ name, arguments: args }) => ({ name, arguments: args }) as SubscriptionTarget),
      ended() {
        const end = server.told.ends.find(isMine)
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
