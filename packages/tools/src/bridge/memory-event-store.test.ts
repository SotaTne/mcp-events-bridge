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
  expect(await store.putIfAbsent('1', eventOf('牛乳'))).toEqual({ notified: false })
  expect(await store.putIfAbsent('1', eventOf('パン'))).toEqual({ notified: false })
  await store.markNotified('1')
  expect(await store.putIfAbsent('1', eventOf('パン'))).toEqual({ notified: true })
  expect(await store.get('1')).toEqual(eventOf('牛乳'))
})

it('預けた後や読んだ後に手元のものを変えても、預けたものは変わらない', async () => {
  const store = createMemoryEventStore()
  const event = eventOf('牛乳')
  await store.putIfAbsent('1', event)
  event.name = 'todo.viewed'
  ;(await store.get('1'))!.name = 'todo.viewed'
  expect(await store.get('1')).toEqual(eventOf('牛乳'))
})

it('1000 件を超えたら古いものから忘れ、忘れたものに印を付けても戻らない', async () => {
  const store = createMemoryEventStore()
  for (let id = 0; id <= 1000; id += 1) await store.putIfAbsent(`${id}`, eventOf(`${id}`))
  await store.markNotified('0')
  expect(await store.get('0')).toBeNull()
  expect(await store.get('1')).not.toBeNull()
  expect(await store.get('1000')).not.toBeNull()
})
