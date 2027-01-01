import type { StoredEvent } from '@mcp-events-polyfill/core'
import { expect, it } from 'vitest'
import { createMemoryEventStore } from './memory-event-store'

const eventOf = (title: string): StoredEvent => ({
  refId: 'evt_1',
  name: 'todo.created',
  data: { title },
  receivedAt: '2026-01-01T00:00:00Z',
})

it('同じ所には最初の 1 件だけを預け、知らせ終えたかを答える', async () => {
  const store = createMemoryEventStore()
  expect(await store.putIfAbsent('alice/1', eventOf('牛乳'))).toEqual({ notified: false })
  expect(await store.putIfAbsent('alice/1', eventOf('パン'))).toEqual({ notified: false })
  await store.markNotified('alice/1')
  expect(await store.putIfAbsent('alice/1', eventOf('パン'))).toEqual({ notified: true })
  expect(await store.get('alice/1')).toEqual(eventOf('牛乳'))
})

it('預けた後や読んだ後に手元のものを変えても、預けたものは変わらない', async () => {
  const store = createMemoryEventStore()
  const event = eventOf('牛乳')
  await store.putIfAbsent('alice/1', event)
  event.name = 'todo.viewed'
  ;(await store.get('alice/1'))!.name = 'todo.viewed'
  expect(await store.get('alice/1')).toEqual(eventOf('牛乳'))
})

it('1000 件を超えたら、一番多い人の古いものから忘れ、忘れたものに印を付けても戻らない', async () => {
  const store = createMemoryEventStore()
  await store.putIfAbsent('alice/1', eventOf('牛乳'))
  for (let id = 0; id < 1000; id += 1) await store.putIfAbsent(`bob/${id}`, eventOf(`${id}`))
  await store.markNotified('bob/0')
  expect(await store.get('bob/0')).toBeNull()
  expect(await store.get('bob/1')).not.toBeNull()
  expect(await store.get('bob/999')).not.toBeNull()
  expect(await store.get('alice/1')).not.toBeNull()
})
