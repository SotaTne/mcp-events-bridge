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
  type SubscriptionEnd,
} from '@mcp-events-polyfill/tools'
import { z } from 'zod/v4'

export type Mode = BridgeMode
export const PROJECT = '仕事'

interface ServerOptions {
  mode: Mode
  /** How long a webhook subscription lives without a renewal. */
  webhookTtlMs?: number
  /** False for a server that does not know MCP Events. */
  offersEvents?: boolean
}

interface Todo {
  title: string
  owner: string
  project: string
}

type TodoOptions = Partial<Omit<Todo, 'title'>> & {
  eventId?: string
  _meta?: Record<string, unknown>
}

/**
 * A todo server that offers MCP Events, with the polyfill installed beside them. Whatever goes
 * wrong is done here, so that it is the same for whoever receives the events.
 */
export function startServer({ mode, webhookTtlMs = 600_000, offersEvents = true }: ServerOptions) {
  // What outlives a process.
  const webhookStore = new InMemoryWebhookSubscriptionStore()
  const stored = new Map()
  const cursors = new Map<string, string>()
  const completed: (Todo & { at: Date })[] = []
  /** What the polyfill told the application. */
  const told = {
    notified: [] as { id: string; principal: string }[],
    errors: [] as Error[],
    ends: [] as SubscriptionEnd[],
  }
  /** Where the clients that support MCP Events take webhooks, by origin. */
  const receivers = new Map<string, (request: Request) => Promise<Response>>()
  /** The method of every Events request, in order. */
  const requests: string[] = []

  let connection = new AbortController()
  let failures = 0
  let checkFailures = 0
  let networkIsDown = false
  let schemaVersion = 1
  let firstKept = 0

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
      store: {
        put: async (id, event) => void stored.set(id, event),
        get: async (id) => stored.get(id) ?? null,
      },
      cursorStore: {
        get: async (key) => cursors.get(key) ?? null,
        put: async (key, cursor) => void cursors.set(key, cursor),
        delete: async (key) => void cursors.delete(key),
      },
      notify: (ref, { principal }) => void told.notified.push({ id: ref.id, principal }),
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
      webhookStore,
      webhookRetryDelaysMs: [1],
      webhookSender: async (request) =>
        networkIsDown ? { error: 'connection_refused' } : send(request),
    })

    const inputSchema = z.object({ project: z.string().meta({ 'x-mcp-header': 'Project' }) })
    const payloadSchema = z.object({ title: z.string(), owner: z.string(), project: z.string() })
    const isFor = (principal: string | null, wanted: string, { owner, project }: Todo) =>
      owner === principal && project === wanted
    const common = { inputSchema, payloadSchema }
    const emitted = {
      ...common,
      emitOnly: true as const,
      match: (
        ctx: { principal: string | null },
        event: { data: Todo },
        args: { project: string },
      ) => isFor(ctx.principal, args.project, event.data),
    }
    const created = events.registerEvent('todo.created', emitted)
    const viewed = events.registerEvent('todo.viewed', { ...emitted, replay: false })
    const completion = events.registerEvent('todo.completed', {
      ...common,
      check(ctx, args, cursor) {
        if (stopped) return new Promise(() => {})
        if (checkFailures > 0) {
          checkFailures -= 1
          throw new Error('The todo database is down')
        }
        if (cursor === null) return { events: [], cursor: `${schemaVersion}:${completed.length}` }
        const [version, position] = cursor.split(':').map(Number) as [number, number]
        if (version !== schemaVersion) {
          throw new EventsError('unsupported', 'The schema changed', { reason: 'schema_changed' })
        }
        const from = Math.max(position, firstKept)
        const to = Math.min(completed.length, from + (ctx.maxEvents ?? completed.length))
        return {
          events: completed
            .slice(from, to)
            .map(({ at, ...todo }, index) => ({
              eventId: `completed-${from + index}`,
              timestamp: at.toISOString(),
              data: todo,
            }))
            .filter(({ data }) => isFor(ctx.principal, args.project, data)),
          cursor: `${schemaVersion}:${to}`,
          hasMore: to < completed.length,
          truncated: position < firstKept,
        }
      },
    })
    const elsewhere =
      mode === 'poll' ? { poll: false as const } : { push: false as const, webhook: false as const }
    events.registerEvent('todo.elsewhere', { ...emitted, delivery: elsewhere })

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
      await Promise.all([created, viewed, completion].map((type) => type.terminate(error)))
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
    return async (title: string, { eventId, _meta, ...todo }: TodoOptions = {}) => {
      const data = { title, owner: 'alice', project: PROJECT, ...todo }
      await current[type].emit({ data, ...(eventId && { eventId }), ...(_meta && { _meta }) })
      await current.events.settled()
    }
  }

  return {
    mode,
    told,
    receivers,
    requests,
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
      completed.push({ title, owner: 'alice', project: PROJECT, at, ...todo })
    },

    /** The next Events requests get a 503. */
    failNext: (count = 1) => void (failures = count),
    /** Looking for completed todos fails this many times. */
    failChecks: (count = 1) => void (checkFailures = count),
    dropConnections,
    setNetworkDown: (isDown: boolean) => void (networkIsDown = isDown),
    /** The oldest completed todos are not kept any longer. */
    forgetCompleted: (count: number) => void (firstKept = count),
    /** Positions from before mean nothing any longer. */
    changeSchema: () => void (schemaVersion += 1),
    revoke: () => current.terminateAll(new EventsError('forbidden', 'revoked')),
    stop: () => current.stop(),
    /** Starts a process that shares nothing in memory with the one before. */
    start: () => void (current = startProcess()),
  }
}

export type TodoServer = ReturnType<typeof startServer>
