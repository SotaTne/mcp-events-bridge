import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { z } from 'zod/v4'
import { localFactory } from './client'

export const auth = { clientId: 'a', token: 'test', scopes: [] }
export const params = { name: 'todo.created', arguments: { project: '仕事' } }
export function todos(ended: (principal: string | null) => void = () => {}) {
  const events = new EventsExtension({
    getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
  })
  const todo = events.registerEvent(params.name, {
    emitOnly: true,
    inputSchema: z.object({ project: z.string().meta({ 'x-mcp-header': 'Project' }) }),
    payloadSchema: z.object({ seq: z.number() }),
    match: (ctx) => ctx.principal === 'a',
    onUnsubscribe: (ctx) => {
      ended(ctx.principal)
    },
  })
  const createPipe = localFactory(events)
  return {
    createPipe,
    pipe: createPipe(auth),
    todo,
    changeHeader() {
      todo.update({
        inputSchema: z.object({ project: z.string().meta({ 'x-mcp-header': 'Workspace' }) }),
      })
    },
  }
}

export function pollOnly() {
  const events = new EventsExtension()
  events.registerEvent('poll.only', {
    emitOnly: true,
    delivery: { push: false },
    payloadSchema: z.object({}),
  })
  const pipe = localFactory(events)(auth)
  const input = { name: 'poll.only' }
  return { pipe, input }
}
export function inbox(check: (user: string | null, limit: number | undefined) => void = () => {}) {
  const events = new EventsExtension({
    getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
  })
  events.registerEvent('inbox.changed', {
    payloadSchema: z.object({ owner: z.string() }),
    check(ctx) {
      check(ctx.principal, ctx.maxEvents)
      return { cursor: null, events: [{ eventId: 'e1', data: { owner: ctx.principal! } }] }
    },
  })
  const pipe = localFactory(events)(auth)
  const request = { name: 'inbox.changed', maxEvents: 3 }
  return { pipe, request }
}
export function ownedTodos() {
  const events = new EventsExtension({
    getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
  })
  const todo = events.registerEvent('todo.created', {
    emitOnly: true,
    payloadSchema: z.object({ owner: z.string() }),
    match: (ctx, event) => ctx.principal === event.data.owner,
  })
  const createPipe = localFactory(events)
  return { createPipe, todo }
}
export function registry() {
  const events = new EventsExtension({ getPrincipal: (c) => c.http?.authInfo?.clientId ?? null })
  const base = { emitOnly: true as const, payloadSchema: z.object({}) }
  events.registerEvent('plain', { ...base, inputSchema: z.object({}) })
  events.registerEvent('tagged', {
    ...base,
    inputSchema: z.object({ key: z.string().meta({ 'x-mcp-header': 'Tag' }) }),
  })
  return localFactory(events)
}
