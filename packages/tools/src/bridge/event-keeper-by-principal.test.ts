import type { Event } from '@mcp-events-polyfill/core'
import { describe, expect, it, vi } from 'vitest'
import { createEventKeeperByPrincipal } from './event-keeper-by-principal'
import { createMemoryEventStore } from './memory-event-store'
import type { Recipient, SubscriptionTarget } from './types'

const target = { name: 'todo.created', arguments: { project: '仕事', by: 'bob' } }
const event = {
  name: 'todo.created',
  eventId: 'upstream_1',
  data: { title: '牛乳', viewed: false },
}

it('保存すると id だけの参照を返し、本人は id で中身を取り出せる', async () => {
  const keeper = createEventKeeperByPrincipal(createMemoryEventStore())
  const { ref } = await keeper.keep({ principal: 'alice' }, target, event)
  expect(ref).toEqual({ id: expect.any(String), name: 'todo.created', tool: 'events_read_by_id' })
  expect(await keeper.read('alice', ref.id)).toMatchObject(event)
})

it('届け先が違っても、本人なら読める', async () => {
  const keeper = createEventKeeperByPrincipal(createMemoryEventStore())
  const { ref } = await keeper.keep({ principal: 'alice', destination: 'codex' }, target, event)
  expect(await keeper.read('alice', ref.id)).toMatchObject(event)
})

it('他人の id を知っていても取り出せず、自分の場所の外も読めない', async () => {
  const store = createMemoryEventStore()
  const keeper = createEventKeeperByPrincipal(store)
  const { ref } = await keeper.keep({ principal: 'alice' }, target, event)
  expect(await keeper.read('mallory', ref.id)).toBeNull()

  // 保存先がキーをパスとして読む場合でも、自分の場所から出られない。
  const get = vi.spyOn(store, 'get')
  await keeper.read('mallory', `../alice/${ref.id}`)
  await keeper.read('mallory/../alice', ref.id)
  expect(get.mock.calls).toEqual([
    [expect.stringMatching(/^mallory\/[^/]+$/)],
    [expect.stringMatching(/^mallory%2F[^/]+\/[^/]+$/)],
  ])
})

describe('同じ購読に、同じイベントがもう一度届いたとき', () => {
  /** Keeps the event as `alice` first, then again. Answers both IDs. */
  async function keepTwice({
    recipient = { principal: 'alice' },
    subscribed = {},
    again = {},
  }: {
    recipient?: Recipient
    subscribed?: Partial<SubscriptionTarget>
    again?: Partial<Event>
  }) {
    const keeper = createEventKeeperByPrincipal(createMemoryEventStore())
    const first = await keeper.keep({ principal: 'alice' }, target, event)
    const second = await keeper.keep(
      recipient,
      { ...target, ...subscribed },
      { ...event, ...again },
    )
    return { keeper, first: first.ref.id, second: second.ref.id }
  }

  it.each<[string, Parameters<typeof keepTwice>[0]]>([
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
    const { first, second } = await keepTwice(params)
    expect(second).toBe(first)
  })

  it.each<[string, Parameters<typeof keepTwice>[0]]>([
    ['利用者', { recipient: { principal: 'bob' } }],
    ['届け先', { recipient: { principal: 'alice', destination: 'codex' } }],
    ['購読した種類', { subscribed: { name: 'todo.viewed' } }],
    ['購読した条件', { subscribed: { arguments: {} } }],
    ['eventId', { again: { eventId: 'upstream_2' } }],
    ['中身', { again: { data: { title: '牛乳', viewed: true } } }],
  ])('違うところがあれば、別の id になる: %s', async (_, params) => {
    const { first, second } = await keepTwice(params)
    expect(second).not.toBe(first)
  })

  it('知らせ終えたかは、届け先ごとに答える', async () => {
    const keeper = createEventKeeperByPrincipal(createMemoryEventStore())
    const [codex, muse] = ['codex', 'muse'].map((destination) => ({
      principal: 'alice',
      destination,
    }))
    const { ref, notified } = await keeper.keep(codex!, target, event)
    expect(notified).toBe(false)
    expect(await keeper.keep(codex!, target, event)).toMatchObject({ notified: false })
    await keeper.markNotified('alice', ref.id)
    expect(await keeper.keep(codex!, target, event)).toEqual({ ref, notified: true })
    expect(await keeper.keep(muse!, target, event)).toMatchObject({ notified: false })
  })

  it('中身が変わっていれば、前のものも後のものも読める', async () => {
    const data = { title: '牛乳', viewed: true }
    const { keeper, first, second } = await keepTwice({ again: { data } })
    expect(await keeper.read('alice', first)).toMatchObject({ data: event.data })
    expect(await keeper.read('alice', second)).toMatchObject({ data })
  })
})
