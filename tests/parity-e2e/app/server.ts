import { createMcpHandler, McpServer, type AuthInfo } from '@modelcontextprotocol/server'
import {
  EventsError,
  EventsExtension,
  InMemoryWebhookSubscriptionStore,
  type WebhookSender,
} from '@modelcontextprotocol/server/ext/events'
import {
  createEventsBridge,
  registerEventsTools,
  type BridgeMode,
  type ConnectorMessage,
  type Recipient,
  type SubscriptionEnd,
  type SubscriptionGap,
} from '@mcp-events-polyfill/tools'
import { positionOf, registerTodoEvents, type Completions, type Todo } from './todo-events'

export type Mode = BridgeMode
export const PROJECT = '仕事'
/** Where an agent's client says which conversation a tool call comes from, as Codex's does. */
export const THREAD = 'example.com/thread'

interface ServerOptions {
  mode: Mode
  /** How long a webhook subscription lives without a renewal. */
  webhookTtlMs?: number
  /** How many subscriptions the server takes. Each user gets a quarter. */
  maxSubscriptions?: number
  /** How often the server says on a quiet push stream that it is still there. */
  heartbeatMs?: number
  /** What the type of the events from `create` is called. */
  createdName?: string
  /** False for a server that does not know MCP Events. */
  offersEvents?: boolean
}

type TodoOptions = Partial<Omit<Todo, 'title'>>

interface EventOptions {
  eventId?: string
  timestamp?: string
  _meta?: Record<string, unknown>
}

/**
 * A todo server that offers MCP Events, with the polyfill installed beside them. Whatever goes
 * wrong is done here, so that it is the same for whoever receives the events.
 */
export function startServer({
  mode,
  webhookTtlMs = 600_000,
  maxSubscriptions,
  heartbeatMs,
  createdName = 'todo.created',
  offersEvents = true,
}: ServerOptions) {
  // What outlives a process.
  const webhookStore = new InMemoryWebhookSubscriptionStore()
  const stored = new Map()
  const notified = new Set<string>()
  const cursors = new Map<string, string>()
  const completions: Completions = { todos: [], firstKept: 0, schemaVersion: 1 }
  /** What the polyfill told the application. */
  const told = {
    notified: [] as (Recipient & ConnectorMessage)[],
    errors: [] as Error[],
    gaps: [] as SubscriptionGap[],
    ends: [] as SubscriptionEnd[],
  }
  /** Where the clients that support MCP Events take webhooks, by origin. */
  const receivers = new Map<string, (request: Request) => Promise<Response>>()
  /** The method of every Events request, in order. */
  const requests: string[] = []

  let connection = new AbortController()
  let failures = 0
  let storeFailures = 0
  let networkIsDown = false

  const deliverOverNetwork: WebhookSender = async ({ url, headers, body }) => {
    const receive = receivers.get(new URL(url).origin)
    if (!receive) return { error: 'connection_refused' }
    const response = await receive(new Request(url, { method: 'POST', headers, body }))
    return { status: response.status, body: await response.text() }
  }

  function startProcess() {
    let stopped = false
    const bridge = createEventsBridge({
      modes: [mode] as ['webhook'], // The options are those of every mode, so any will do.
      fetch: (request, authInfo) => reach(request, authInfo),
      principalOf: (authInfo) => authInfo?.clientId,
      webhookMasterSecret: 'a-master-secret-of-32-characters',
      webhookStore,
      store: {
        async putIfAbsent(id, event) {
          if (storeFailures > 0) {
            storeFailures -= 1
            throw new Error('The store is down')
          }
          if (!stored.has(id)) stored.set(id, event)
          return { notified: notified.has(id) }
        },
        markNotified: async (id) => void notified.add(id),
        get: async (id) => stored.get(id) ?? null,
      },
      cursorStore: {
        get: async (key) => cursors.get(key) ?? null,
        put: async (key, cursor) => void cursors.set(key, cursor),
        delete: async (key) => void cursors.delete(key),
      },
      destinationOf: ({ _meta }) => _meta?.[THREAD] as string | undefined,
      createConnector: (recipient) => ({
        sendMessage: (message) => void told.notified.push({ ...recipient, ...message }),
      }),
      onSubscriptionGap: (gap) => void told.gaps.push(gap),
      onSubscriptionEnd: (end) => void told.ends.push(end),
      onError: (error) => void told.errors.push(error),
    })
    const send =
      mode === 'webhook'
        ? bridge.createWebhookSender({ passthrough: deliverOverNetwork })
        : deliverOverNetwork
    const events = new EventsExtension({
      getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
      defaultNextPollMs: 20,
      checkIntervalMs: 10,
      webhookTtlMs,
      maxSubscriptions,
      ...(heartbeatMs && { heartbeatMs }),
      webhookStore,
      webhookRetryDelaysMs: [1],
      webhookSender: async (request) =>
        networkIsDown ? { error: 'connection_refused' } : send(request),
    })

    const { created, viewed, completed } = registerTodoEvents(events, {
      mode,
      createdName,
      completions,
      isStopped: () => stopped,
    })

    const mcpHandler = createMcpHandler(() => {
      const extensions = offersEvents ? [events] : []
      const server = new McpServer({ name: 'todo', version: '1' }, { extensions })
      registerEventsTools(server, bridge)
      return server
    })

    /** An Events request, from a client or from the polyfill. */
    async function reach(request: Request, authInfo: AuthInfo | undefined): Promise<Response> {
      const method = request.headers.get('mcp-method')
      if (!method?.startsWith('events/')) return mcpHandler.fetch(request, { authInfo })
      requests.push(method)
      if (method !== 'events/list' && failures > 0) {
        failures -= 1
        return new Response('Service Unavailable', { status: 503 })
      }
      const response = await mcpHandler.fetch(request, { authInfo })
      if (method !== 'events/stream' || !response.body) return response
      const body = response.body.pipeThrough(new TransformStream(), { signal: connection.signal })
      return new Response(body, response)
    }

    const terminateAll = async (error: EventsError) => {
      await Promise.all([created, viewed, completed].map((type) => type.terminate(error)))
    }
    const stop = () => {
      stopped = true
      dropConnections()
    }
    return { events, created, viewed, bridge, reach, terminateAll, stop }
  }

  let current = startProcess()

  function dropConnections() {
    connection.abort()
    connection = new AbortController()
  }

  function emitOn(type: 'created' | 'viewed') {
    return async (
      title: string,
      { eventId, timestamp, _meta, ...todo }: TodoOptions & EventOptions = {},
    ) => {
      const data = { title, owner: 'alice', project: PROJECT, ...todo }
      await current[type].emit({
        data,
        ...(eventId && { eventId }),
        ...(timestamp && { timestamp }),
        ...(_meta && { _meta }),
      })
      await current.events.settled()
    }
  }

  return {
    mode,
    told,
    receivers,
    requestCount: (method: string) => requests.filter((made) => made === method).length,
    /** The network in front of the server. Whoever it is, their credentials must be valid. */
    async fetch(request: Request, authInfo: AuthInfo): Promise<Response> {
      if ((authInfo.expiresAt ?? Infinity) * 1000 <= Date.now()) {
        return new Response('Unauthorized', { status: 401 })
      }
      return current.reach(request, authInfo)
    },
    /** What an application on the server can do with the polyfill. */
    bridge: () => current.bridge,

    /** The server says so when it happens. It forgets what happened when it stops. */
    create: emitOn('created'),
    /** As `create`, but nothing can be sent again. */
    view: emitOn('viewed'),
    /** The server finds out by looking. What happened stays there when it stops. */
    complete(title: string, { at = new Date(), ...todo }: TodoOptions & { at?: Date } = {}) {
      completions.todos.push({ title, owner: 'alice', project: PROJECT, at, ...todo })
    },

    /** The position from which only what comes after the first `count` completed todos is new. */
    positionAfter: (count: number) => positionOf(completions, count),

    /** The next Events requests get a 503. */
    failNext: (count = 1) => void (failures = count),
    /** The next event does not get kept. Only the polyfill keeps events outside the agent. */
    failStore: () => void (storeFailures = 1),
    dropConnections,
    setNetworkDown: (isDown: boolean) => void (networkIsDown = isDown),
    /** The oldest completed todos are not kept any longer. */
    forgetCompleted: (count: number) => void (completions.firstKept = count),
    /** Positions from before mean nothing any longer. */
    changeSchema: () => void (completions.schemaVersion += 1),
    revoke: () => current.terminateAll(new EventsError('forbidden', 'revoked')),
    stop: () => current.stop(),
    /** Starts a process that shares nothing in memory with the one before. */
    async start() {
      // The SDK takes a subscription made in the same millisecond for one of the new process.
      await new Promise((resolve) => setTimeout(resolve, 5))
      current = startProcess()
    },
  }
}

export type TodoServer = ReturnType<typeof startServer>
