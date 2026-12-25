import { expect, it, vi, onTestFinished } from 'vitest'
import {
  createTodoServer,
  params,
  createOwnedTodoServer,
  createPollOnlyServer,
} from '../app/events'

it('push: poll 専用イベントの購読を拒否する', async () => {
  const { pipe, target } = createPollOnlyServer()
  await expect(pipe.subscribePush(target)).rejects.toMatchObject({
    name: 'NoCompatibleDeliveryModeError',
    offered: ['poll'],
  })
})

it('push: ループを抜けると購読が終了する', async () => {
  const ended = vi.fn()
  const { pipe, todo } = createTodoServer(ended)
  const stream = await pipe.subscribePush(params)
  await todo.emit({ data: { seq: 3 } })
  for await (const event of stream) {
    expect(event.data).toEqual({ seq: 3 })
    break
  }
  await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce())
})

it('cancel: 読み取り開始前でも購読を解除できる', async () => {
  const ended = vi.fn()
  const { pipe } = createTodoServer(ended)
  const stream = await pipe.subscribePush(params)
  await stream.cancel()
  await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce())
})

async function openParallelStreams() {
  const { createPipe, todo } = createOwnedTodoServer()
  const streams = await Promise.all(
    ['a', 'b', 'a'].map((clientId) =>
      createPipe({ clientId, token: 'test', scopes: [] }).subscribePush({ name: 'todo.created' }),
    ),
  )
  const seen = streams.map(() => [] as unknown[])
  const loops = streams.map(async (stream, i) => {
    for await (const event of stream) seen[i]!.push(event.data.owner)
  })
  async function emit() {
    for (const owner of ['a', 'b']) await todo.emit({ data: { owner } })
  }

  onTestFinished(async () => {
    await Promise.all(streams.map((s) => s.cancel()))
    await Promise.all(loops)
  })
  return { streams, loops, emit, seen }
}

it('push: 同じ条件の購読にもそれぞれ本人宛のイベントが届く', async () => {
  const { emit, seen } = await openParallelStreams()
  await emit()
  await vi.waitFor(() => expect(seen).toEqual([['a'], ['b'], ['a']]))
})

it('cancel: 同じ条件のもう一方の購読には配信を続ける', async () => {
  const { streams, loops, seen, emit } = await openParallelStreams()
  await streams[0]!.cancel()
  await loops[0]
  await emit()
  await vi.waitFor(() => expect(seen).toEqual([[], ['b'], ['a']]))
})
