import { EventsError, type EventsExtension } from '@modelcontextprotocol/server/ext/events'
import type { BridgeMode } from '@mcp-events-polyfill/tools'
import { z } from 'zod/v4'

export interface Todo {
  title: string
  owner: string
  project: string
}

/** The completed todos, where the server looks for them. */
export interface Completions {
  todos: (Todo & { at: Date })[]
  /** The ones before this are not kept any longer. */
  firstKept: number
  /** A position from another version means nothing. */
  schemaVersion: number
}

interface TodoEventsOptions {
  mode: BridgeMode
  createdName: string
  completions: Completions
  isStopped: () => boolean
}

/** The cursor for having received this many of the completed todos. */
export const positionOf = ({ schemaVersion }: Completions, count: number) =>
  `${schemaVersion}:${count}`

const inputSchema = z.object({ project: z.string().meta({ 'x-mcp-header': 'Project' }) })
const payloadSchema = z.object({ title: z.string(), owner: z.string(), project: z.string() })
const common = { inputSchema, payloadSchema }

const isFor = (principal: string | null, wanted: string, { owner, project }: Todo) =>
  owner === principal && project === wanted

/** The events a todo server offers: who gets which, and from where. */
export function registerTodoEvents(
  events: EventsExtension,
  { mode, createdName, completions, isStopped }: TodoEventsOptions,
) {
  const emitted = {
    ...common,
    emitOnly: true as const,
    match: (ctx: { principal: string | null }, event: { data: Todo }, args: { project: string }) =>
      isFor(ctx.principal, args.project, event.data),
  }
  const created = events.registerEvent(createdName, {
    ...emitted,
    description: 'A todo was created.',
    _meta: { 'example.com/icon': 'plus' },
  })
  const viewed = events.registerEvent('todo.viewed', { ...emitted, replay: false })
  const completed = events.registerEvent('todo.completed', {
    ...common,
    check(ctx, args, cursor) {
      if (isStopped()) return new Promise(() => {})
      const { todos, firstKept, schemaVersion } = completions
      if (cursor === null) return { events: [], cursor: positionOf(completions, todos.length) }
      const [version, position] = cursor.split(':').map(Number) as [number, number]
      if (version !== schemaVersion) {
        throw new EventsError('unsupported', 'The schema changed', { reason: 'schema_changed' })
      }
      const from = Math.max(position, firstKept)
      const to = Math.min(todos.length, from + (ctx.maxEvents ?? todos.length))
      return {
        events: todos
          .slice(from, to)
          .map(({ at, ...todo }, index) => ({
            eventId: `completed-${from + index}`,
            timestamp: at.toISOString(),
            data: todo,
          }))
          .filter(({ data }) => isFor(ctx.principal, args.project, data)),
        cursor: positionOf(completions, to),
        hasMore: to < todos.length,
        truncated: position < firstKept,
      }
    },
  })
  const elsewhere =
    mode === 'poll' ? { poll: false as const } : { push: false as const, webhook: false as const }
  events.registerEvent('todo.elsewhere', { ...emitted, delivery: elsewhere })
  return { created, viewed, completed }
}
