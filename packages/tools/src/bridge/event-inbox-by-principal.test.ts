import type { Event } from '@mcp-events-polyfill/core'
import { describe, expect, it, vi } from 'vitest'
import { createEventInboxByPrincipal } from './event-inbox-by-principal'
import { createMemoryEventStore } from './memory-event-store'
import type { Recipient, SubscriptionTarget } from './types'

const target = { name: 'todo.created', arguments: { project: '仕事', by: 'bob' } }
const event = {
  name: 'todo.created',
  eventId: 'upstream_1',
  data: { title: '牛乳', viewed: false },
}

it('保存すると id だけの参照を返し、本人は id で中身を取り出せる', async () => {
  const inbox = createEventInboxByPrincipal(createMemoryEventStore())
  const { ref } = await inbox.put({ principal: 'alice' }, target, event)
  expect(ref).toEqual({ id: expect.any(String), name: 'todo.created', tool: 'events_read_by_id' })
  expect(await inbox.read('alice', ref.id)).toMatchObject(event)
})

it('届け先が違っても、本人なら読める', async () => {
  const inbox = createEventInboxByPrincipal(createMemoryEventStore())
  const { ref } = await inbox.put({ principal: 'alice', destination: 'codex' }, target, event)
  expect(await inbox.read('alice', ref.id)).toMatchObject(event)
})

it('他人の id を知っていても取り出せず、自分の場所の外も読めない', async () => {
  const store = createMemoryEventStore()
  const inbox = createEventInboxByPrincipal(store)
  const { ref } = await inbox.put({ principal: 'alice' }, target, event)
  expect(await inbox.read('mallory', ref.id)).toBeNull()

  // 保存先がキーをパスとして読む場合でも、自分の場所から出られない。
  const get = vi.spyOn(store, 'get')
  await inbox.read('mallory', `../alice/${ref.id}`)
  await inbox.read('mallory/../alice', ref.id)
  expect(get.mock.calls).toEqual([
    [expect.stringMatching(/^mallory\/[^/]+$/)],
    [expect.stringMatching(/^mallory%2F[^/]+\/[^/]+$/)],
  ])
})

describe('同じ購読に、同じイベントがもう一度届いたとき', () => {
  /** Keeps the event as `alice` first, then again. Answers both IDs. */
  async function putTwice({
    recipient = { principal: 'alice' },
    subscribed = {},
    again = {},
  }: {
    recipient?: Recipient
    subscribed?: Partial<SubscriptionTarget>
    again?: Partial<Event>
  }) {
    const inbox = createEventInboxByPrincipal(createMemoryEventStore())
    const first = await inbox.put({ principal: 'alice' }, target, event)
    const second = await inbox.put(recipient, { ...target, ...subscribed }, { ...event, ...again })
    return { inbox, first: first.ref.id, second: second.ref.id }
  }

  it.each<[string, Parameters<typeof putTwice>[0]]>([
    ['まったく同じ', {}],
    [
      '条件と中身の書き順だけが違う',
      {
        subscribed: { arguments: { by: 'bob', project: '仕事' } },
        again: { data: { viewed: false, title: '牛乳' } },
      },
    ],
    ['起きた時刻が違う', { again: { timestamp: '2026-01-01T00:00:01Z' } }],
  ])('id は同じになる: %s', async (_, params) => {
    const { first, second } = await putTwice(params)
    expect(second).toBe(first)
  })

  it.each<[string, Parameters<typeof putTwice>[0]]>([
    ['利用者', { recipient: { principal: 'bob' } }],
    ['届け先', { recipient: { principal: 'alice', destination: 'codex' } }],
    ['購読した種類', { subscribed: { name: 'todo.viewed' } }],
    ['購読した条件', { subscribed: { arguments: {} } }],
    ['eventId', { again: { eventId: 'upstream_2' } }],
    ['中身', { again: { data: { title: '牛乳', viewed: true } } }],
  ])('違うところがあれば、別の id になる: %s', async (_, params) => {
    const { first, second } = await putTwice(params)
    expect(second).not.toBe(first)
  })

  it('知らせ終えたかは、届け先ごとに答える', async () => {
    const inbox = createEventInboxByPrincipal(createMemoryEventStore())
    const [codex, muse] = ['codex', 'muse'].map((destination) => ({
      principal: 'alice',
      destination,
    }))
    const { ref, notified } = await inbox.put(codex!, target, event)
    expect(notified).toBe(false)
    expect(await inbox.put(codex!, target, event)).toMatchObject({ notified: false })
    await inbox.markNotified('alice', ref.id)
    expect(await inbox.put(codex!, target, event)).toEqual({ ref, notified: true })
    expect(await inbox.put(muse!, target, event)).toMatchObject({ notified: false })
  })

  it('中身が変わっていれば、前のものも後のものも読める', async () => {
    const data = { title: '牛乳', viewed: true }
    const { inbox, first, second } = await putTwice({ again: { data } })
    expect(await inbox.read('alice', first)).toMatchObject({ data: event.data })
    expect(await inbox.read('alice', second)).toMatchObject({ data })
  })
})
