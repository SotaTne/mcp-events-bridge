import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { z } from 'zod/v4'
import { createPipeFactory } from './client'

export const auth = { clientId: 'a', token: 'test', scopes: [] }
const byClientId = () =>
  new EventsExtension({ getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null })
export const params = { name: 'todo.created', arguments: { project: '仕事' } }
export function createTodoServer(ended: (principal: string | null) => void = () => {}) {
  const events = byClientId()
  const todo = events.registerEvent(params.name, {
    emitOnly: true,
    inputSchema: z.object({ project: z.string().meta({ 'x-mcp-header': 'Project' }) }),
    payloadSchema: z.object({ seq: z.number() }),
    match: (ctx) => ctx.principal === 'a',
    onUnsubscribe: (ctx) => {
      ended(ctx.principal)
    },
  })
  const createPipe = createPipeFactory(events)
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

export function createPollOnlyServer() {
  const events = new EventsExtension()
  events.registerEvent('poll.only', {
    emitOnly: true,
    delivery: { push: false },
    payloadSchema: z.object({}),
  })
  const pipe = createPipeFactory(events)(auth)
  const target = { name: 'poll.only' }
  return { pipe, target }
}
export function createInboxServer(
  check: (user: string | null, limit: number | undefined) => void = () => {},
) {
  const events = byClientId()
  events.registerEvent('inbox.changed', {
    payloadSchema: z.object({ owner: z.string() }),
    check(ctx) {
      check(ctx.principal, ctx.maxEvents)
      return { cursor: null, events: [{ eventId: 'e1', data: { owner: ctx.principal! } }] }
    },
  })
  const pipe = createPipeFactory(events)(auth)
  const request = { name: 'inbox.changed', maxEvents: 3 }
  return { pipe, request }
}
export function createOwnedTodoServer() {
  const events = byClientId()
  const todo = events.registerEvent('todo.created', {
    emitOnly: true,
    payloadSchema: z.object({ owner: z.string() }),
    match: (ctx, event) => ctx.principal === event.data.owner,
  })
  const createPipe = createPipeFactory(events)
  return { createPipe, todo }
}
export function createHeaderServer() {
  const events = byClientId()
  const base = { emitOnly: true as const, payloadSchema: z.object({}) }
  events.registerEvent('plain', { ...base, inputSchema: z.object({}) })
  events.registerEvent('tagged', {
    ...base,
    inputSchema: z.object({ key: z.string().meta({ 'x-mcp-header': 'Tag' }) }),
  })
  return createPipeFactory(events)
}
