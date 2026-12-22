import { createMemoryStore } from '@mcp-events-bridge/core'
import {
  createEventsBridge,
  createEventToolDefinitions,
  createWebhookInbox,
} from '@mcp-events-bridge/tools'
import { describe, expect, it } from 'vitest'
import { authOf } from '../app/server'
import { createProcess } from '../app/subscriptions'

const fetch = async () => new Response()
const subscribing = { principalOf: () => 'alice', store: createMemoryStore(), onPublish() {} }
const webhook = () => ({
  webhook: { inbox: createWebhookInbox(), masterSecret: 'a-master-secret-of-32-characters' },
})
const toolsOf = (bridge: Parameters<typeof createEventToolDefinitions>[0]) =>
  createEventToolDefinitions(bridge)
const subscriptionTools = ['events_subscribe', 'events_unsubscribe', 'events_fetch']

describe('modes が決めるツール', () => {
  it.each([
    ['poll', createEventsBridge({ modes: ['poll'], fetch }), ['events_poll']],
    ['push', createEventsBridge({ modes: ['push'], fetch, ...subscribing }), subscriptionTools],
    [
      'poll と webhook',
      createEventsBridge({ modes: ['poll', 'webhook'], fetch, ...subscribing, ...webhook() }),
      ['events_poll', ...subscriptionTools],
    ],
  ])('%s', (_, bridge, names) => {
    expect(toolsOf(bridge).map(({ name }) => name)).toEqual(['events_list', ...names])
  })

  it('delivery を選べるのは、push と webhook の両方があるときだけ', () => {
    const deliveryOf = (bridge: Parameters<typeof toolsOf>[0]) => {
      const tool = toolsOf(bridge).find(({ name }) => name === 'events_subscribe')!
      return (tool.inputSchema.properties as Record<string, unknown>).delivery
    }
    const one = createEventsBridge({ modes: ['poll', 'push'], fetch, ...subscribing })
    expect(deliveryOf(one)).toBeUndefined()
    const both = createEventsBridge({
      modes: ['webhook', 'push'],
      fetch,
      ...subscribing,
      ...webhook(),
    })
    expect(deliveryOf(both)).toMatchObject({ enum: ['webhook', 'push'] })
  })

  it('一覧には、選んだ届け方で使えるイベントだけを出す', async () => {
    const { bridge } = createProcess(['webhook'])
    expect(await bridge.list(authOf('alice'))).toEqual({
      events: [expect.objectContaining({ name: 'todo.created', delivery: ['webhook'] })],
    })
  })
})

it('ツールで購読、通知、取り出し、解除まで通せる', async () => {
  const { bridge, createTodo, notifications } = createProcess(['webhook'])
  const call = (tool: string, args: Record<string, unknown>) =>
    toolsOf(bridge)
      .find(({ name }) => name === tool)!
      .execute(args, authOf('alice'))
  const target = { name: 'todo.created', arguments: { project: '仕事' } }

  expect(await call('events_subscribe', target)).toEqual({
    name: 'todo.created',
    delivery: 'webhook',
    refreshBefore: expect.any(String),
  })
  await createTodo('alice', '自分のタスク')
  expect(await call('events_fetch', { id: notifications[0]!.id })).toMatchObject({
    data: { title: '自分のタスク' },
  })
  await expect(call('events_fetch', { id: 'evt_unknown' })).rejects.toThrow('not found')
  expect(await call('events_unsubscribe', target)).toEqual({
    name: 'todo.created',
    status: 'inactive',
  })
})

// 型チェックで確かめる。エラーにならなくなれば typecheck が失敗する。
it('modes に合わない書き方は型エラーになり、実行しても断る', () => {
  // @ts-expect-error 1 つ以上必要
  void (() => createEventsBridge({ modes: [], fetch }))
  // @ts-expect-error poll だけなら store は使わない
  void (() => createEventsBridge({ modes: ['poll'], fetch, store: createMemoryStore() }))
  // @ts-expect-error poll だけなら subscribe はない
  void (() => createEventsBridge({ modes: ['poll'], fetch }).subscribe)
  // @ts-expect-error push だけなら poll はない
  void (() => createEventsBridge({ modes: ['push'], fetch, ...subscribing }).poll)
  void (() =>
    createEventsBridge({ modes: ['push'], fetch, ...subscribing }).subscribe(
      // @ts-expect-error 選んでいない届け方は指定できない
      { name: 'todo.created', delivery: 'webhook' },
      undefined,
    ))

  // @ts-expect-error push には principalOf、store、onPublish が要る
  expect(() => createEventsBridge({ modes: ['push'], fetch })).toThrow(TypeError)
  // @ts-expect-error webhook には webhook が要る
  expect(() => createEventsBridge({ modes: ['webhook'], fetch, ...subscribing })).toThrow(TypeError)
})
