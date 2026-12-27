import {
  createEventsBridge,
  createEventsToolDefinitions,
  type PollParams,
} from '@mcp-events-polyfill/tools'
import { expect, it } from 'vitest'
import { authOf, createToolsApp } from '../app/server'

const target = { name: 'todo.created', arguments: { project: '仕事' } }

// 使い方は 3 通り。どれでも同じ結果になる。
type Call = (tool: string, args: Record<string, unknown>) => Promise<unknown>
type App = ReturnType<typeof createToolsApp>
const waysToCall: [string, (app: App, user: string) => Promise<Call>][] = [
  [
    'registerEventsTools で登録したツール',
    async ({ connectAgent }, user) => {
      const agent = await connectAgent(user)
      return async (name, args) => {
        const result = await agent.callTool({ name, arguments: args })
        expect(result.content).toEqual([
          { type: 'text', text: JSON.stringify(result.structuredContent) },
        ])
        return result.structuredContent
      }
    },
  ],
  [
    'createEventsToolDefinitions の定義',
    async ({ bridge }, user) => {
      const tools = createEventsToolDefinitions(bridge)
      return (name, args) => tools.find((tool) => tool.name === name)!.execute(args, authOf(user))
    },
  ],
  [
    'bridge の関数',
    async ({ bridge }, user) =>
      (name, args) =>
        name === 'events_list'
          ? bridge.list(authOf(user))
          : bridge.poll(args as PollParams, authOf(user)),
  ],
]

it.each(waysToCall)('%s: 一覧で見つけ、poll で自分のイベントだけを受け取る', async (_, connect) => {
  const app = createToolsApp()
  const call = await connect(app, 'alice')

  // 使えない届き方と、poll できない種類は一覧に出さない。
  expect(await call('events_list', {})).toEqual({
    events: [expect.objectContaining({ name: 'todo.created', delivery: ['poll'] })],
  })

  const first = (await call('events_poll', target)) as { cursor: string }
  expect(first).toMatchObject({ events: [], cursor: expect.any(String) })

  await app.todo.emit({ data: { owner: 'mallory', title: '他人のタスク' } })
  await app.todo.emit({ data: { owner: 'alice', title: '自分のタスク' } })

  const next = (await call('events_poll', { ...target, cursor: first.cursor })) as {
    events: { data: unknown }[]
  }
  expect(next.events.map((event) => event.data)).toEqual([
    { owner: 'alice', title: '自分のタスク' },
  ])
})

it('maxEvents: 件数を区切り、続きがあることを知らせる', async () => {
  const { bridge, todo } = createToolsApp()
  const { cursor } = await bridge.poll(target, authOf('alice'))
  for (const title of ['1', '2']) await todo.emit({ data: { owner: 'alice', title } })
  const page = await bridge.poll({ ...target, cursor, maxEvents: 1 }, authOf('alice'))
  expect(page).toMatchObject({ events: [{ data: { title: '1' } }], hasMore: true })
})

it('maxAgeMs: 古いイベントを飛ばし、取りこぼしがあることを知らせる', async () => {
  const { bridge, todo } = createToolsApp()
  const { cursor } = await bridge.poll(target, authOf('alice'))
  await todo.emit({ data: { owner: 'alice', title: '古い' } })
  await new Promise((resolve) => setTimeout(resolve, 30))
  const result = await bridge.poll({ ...target, cursor, maxAgeMs: 5 }, authOf('alice'))
  expect(result).toMatchObject({ events: [], truncated: true })
})

it.each([
  ['存在しないイベントの種類', { name: 'missing' }],
  ['イベントの種類に合わない引数', { name: 'todo.created', arguments: { project: 1 } }],
  ['ツールにない引数', { ...target, authInfo: authOf('alice') }],
])('エージェントには失敗を理由つきで返す: %s', async (_, args) => {
  const agent = await createToolsApp().connectAgent('mallory')
  const result = await agent.callTool({ name: 'events_poll', arguments: args })
  expect(result).toMatchObject({
    isError: true,
    content: [{ type: 'text', text: expect.stringMatching(/.+/) }],
  })
})

// 型チェックで確かめる。エラーにならなくなれば typecheck が失敗する。
it('modes は 1 つ以上必要で、必要な設定と使える操作は modes で決まる', () => {
  const fetch = async () => new Response()
  const push = { principalOf: () => 'alice', notify() {} }
  // @ts-expect-error 空にはできない
  createEventsBridge({ modes: [], fetch })
  // @ts-expect-error 同じものは 2 回書けない
  createEventsBridge({ modes: ['poll', 'poll'], fetch })
  // @ts-expect-error push には principalOf と notify が要る
  expect(() => createEventsBridge({ modes: ['push'], fetch })).toThrow('principalOf')
  // @ts-expect-error push の設定は、push を選んだときだけ書ける
  createEventsBridge({ modes: ['poll'], fetch, ...push, notify() {} })

  const webhook = { ...push, webhookMasterSecret: 'a-master-secret-of-32-characters' }
  // @ts-expect-error webhook には webhookMasterSecret も要る
  expect(() => createEventsBridge({ modes: ['webhook'], fetch, ...push })).toThrow('masterSecret')
  // @ts-expect-error 購読の届き方は、まだ 1 つしか選べない
  createEventsBridge({ modes: ['webhook', 'push'], fetch, ...webhook })

  const names = (bridge: object) => Object.keys(bridge)
  const both = createEventsBridge({ modes: ['push', 'poll'], fetch, ...push })
  expect(names(both)).toEqual(['list', 'poll', 'subscribe', 'unsubscribe', 'read'])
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
