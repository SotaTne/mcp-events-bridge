import type { EventPipe } from '@mcp-events-polyfill/pipe'
import { InMemoryWebhookSubscriptionStore } from '@modelcontextprotocol/server/ext/events'
import { afterEach, expect, it, vi } from 'vitest'
import { createCallerPipe } from './caller-pipe'
import { createEventsBridge } from './events-bridge'

vi.mock('./caller-pipe')

const fetch = async () => new Response()
const push = {
  principalOf: () => 'alice',
  destinationOf: () => undefined,
  createConnector: () => ({ sendMessage() {} }),
}
const webhook = {
  ...push,
  webhookMasterSecret: 'a-master-secret-of-32-characters',
  webhookStore: new InMemoryWebhookSubscriptionStore(),
}

function answerWith(pipe: Partial<EventPipe>) {
  vi.mocked(createCallerPipe).mockReturnValue(pipe as EventPipe)
}

afterEach(() => {
  vi.resetAllMocks()
})

it('modes で使える操作が決まる', () => {
  const operationsOf = (bridge: object) => Object.keys(bridge)
  const subscribing = ['subscribe', 'status', 'unsubscribe', 'read']
  expect(operationsOf(createEventsBridge({ modes: ['poll'], fetch }))).toEqual(['list', 'poll'])
  expect(operationsOf(createEventsBridge({ modes: ['push'], fetch, ...push }))).toEqual([
    'list',
    ...subscribing,
  ])
  expect(operationsOf(createEventsBridge({ modes: ['push', 'poll'], fetch, ...push }))).toEqual([
    'list',
    'poll',
    ...subscribing,
  ])
  expect(operationsOf(createEventsBridge({ modes: ['webhook'], fetch, ...webhook }))).toEqual([
    'list',
    ...subscribing,
    'createWebhookSender',
  ])
})

// 型チェックで確かめる。エラーにならなくなれば typecheck が失敗する。
it('modes に合わない設定や操作は、書いている時点でわかる', () => {
  // @ts-expect-error 空にはできない
  createEventsBridge({ modes: [], fetch })
  // @ts-expect-error 同じものは 2 回書けない
  createEventsBridge({ modes: ['poll', 'poll'], fetch })
  const { principalOf, destinationOf, createConnector } = push
  expect(() =>
    // @ts-expect-error push には principalOf が要る
    createEventsBridge({ modes: ['push'], fetch, destinationOf, createConnector }),
  ).toThrow('principalOf')
  expect(() =>
    // @ts-expect-error destinationOf も要る。会話を区別しないなら、そう書く
    createEventsBridge({ modes: ['push'], fetch, principalOf, createConnector }),
  ).toThrow('destinationOf')
  expect(() =>
    // @ts-expect-error createConnector も要る
    createEventsBridge({ modes: ['push'], fetch, principalOf, destinationOf }),
  ).toThrow('createConnector')
  // @ts-expect-error push の設定は、push を選んだときだけ書ける
  createEventsBridge({ modes: ['poll'], fetch, ...push, createConnector })
  const { webhookMasterSecret, webhookStore } = webhook
  // @ts-expect-error webhook には webhookMasterSecret も要る
  expect(() => createEventsBridge({ modes: ['webhook'], fetch, ...push, webhookStore })).toThrow(
    'masterSecret',
  )
  expect(() =>
    // @ts-expect-error webhook には、サーバーと同じ webhookStore も要る
    createEventsBridge({ modes: ['webhook'], fetch, ...push, webhookMasterSecret }),
  ).toThrow('webhookStore')
  // @ts-expect-error 購読の届き方は、まだ 1 つしか選べない
  createEventsBridge({ modes: ['webhook', 'push'], fetch, ...webhook })

  const both = createEventsBridge({ modes: ['push', 'poll'], fetch, ...push })
  expect([both.poll, both.subscribe]).not.toContain(undefined)
  const pollOnly = createEventsBridge({ modes: ['poll'], fetch })
  // @ts-expect-error poll だけなら購読はできない
  expect(pollOnly.subscribe).toBeUndefined()
  const pushOnly = createEventsBridge({ modes: ['push'], fetch, ...push })
  // @ts-expect-error webhook の送り口は、webhook を選んだときだけある
  expect(pushOnly.createWebhookSender).toBeUndefined()
  // @ts-expect-error push だけなら poll はできない
  expect(pushOnly.poll).toBeUndefined()
})

it('一覧には、選んだ届き方だけを書き、どれでも受け取れない種類は出さない', async () => {
  const schemas = { inputSchema: {}, payloadSchema: {} }
  answerWith({
    list: async () => ({
      events: [
        { name: 'todo.created', delivery: ['poll', 'push', 'webhook'], ...schemas },
        { name: 'todo.viewed', delivery: ['push', 'webhook'], ...schemas },
        { name: 'todo.reminded', delivery: ['webhook'], ...schemas },
      ],
    }),
  })
  const bridge = createEventsBridge({ modes: ['poll', 'push'], fetch, ...push })
  expect(await bridge.list(undefined)).toEqual({
    events: [
      { name: 'todo.created', delivery: ['poll', 'push'], ...schemas },
      { name: 'todo.viewed', delivery: ['push'], ...schemas },
    ],
  })
})

it('poll には、知っている条件だけを渡し、返事はそのまま返す', async () => {
  const page = { events: [], cursor: '2', hasMore: true, truncated: true }
  const poll = vi.fn<EventPipe['poll']>(async () => page)
  answerWith({ poll })
  const params = {
    name: 'todo.created',
    arguments: { project: '仕事' },
    cursor: '1',
    maxAgeMs: 1000,
    maxEvents: 10,
  }
  const fromAgent = { ...params, unknown: '知らないもの' }
  expect(await createEventsBridge({ modes: ['poll'], fetch }).poll(fromAgent, undefined)).toBe(page)
  expect(poll.mock.calls).toEqual([[params]])
})
