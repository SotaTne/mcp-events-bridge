import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { expect, it, vi } from 'vitest'
import { z } from 'zod/v4'
import { createEventPipe } from '../src/index'

it('同じ条件の並列購読も独立し、一つだけ解除できる', async () => {
  const events = new EventsExtension({
    getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
  })
  const todo = events.registerEvent('todo.created', {
    emitOnly: true,
    payloadSchema: z.object({ owner: z.string() }),
    match: (ctx, event) => ctx.principal === event.data.owner,
  })
  const pipe = createEventPipe({ events, onError: vi.fn() })
  const streams = await Promise.all(
    ['a', 'b', 'a'].map((clientId) =>
      pipe.push({ name: 'todo.created' }, { clientId, token: 'test', scopes: [] }),
    ),
  )
  const seen = streams.map(() => [] as unknown[])
  const loops = streams.map(async (stream, i) => {
    for await (const event of stream) seen[i]!.push(event.data.owner)
  })
  async function emit() {
    for (const owner of ['a', 'b']) await todo.emit({ data: { owner } })
  }
  try {
    await emit()
    await vi.waitFor(() => expect(seen).toEqual([['a'], ['b'], ['a']]))
    await streams[0]!.cancel()
    await loops[0]
    await emit()
    await vi.waitFor(() => expect(seen).toEqual([['a'], ['b', 'b'], ['a', 'a']]))
  } finally {
    await Promise.all(streams.map((s) => s.cancel()))
    await Promise.all(loops)
  }
})
