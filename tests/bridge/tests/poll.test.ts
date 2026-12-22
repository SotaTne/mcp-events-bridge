import {
  createEventsBridge,
  createEventToolDefinitions,
  type PollParams,
} from '@mcp-events-bridge/tools'
import { expect, it } from 'vitest'
import { authOf, createApp } from '../app/server'

const target = { name: 'todo.created', arguments: { project: '仕事' } }

// 使い方は 3 通り。どれでも同じ結果になる。
type Call = (tool: string, args: Record<string, unknown>) => Promise<unknown>
type App = ReturnType<typeof createApp>
const ways: [string, (app: App, user: string) => Promise<Call>][] = [
  [
    'registerEventsTools で登録したツール',
    async ({ agentOf }, user) => {
      const agent = await agentOf(user)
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
    'createEventToolDefinitions の定義',
    async ({ bridge }, user) => {
      const tools = createEventToolDefinitions(bridge)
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

it.each(ways)('%s: 一覧で見つけ、poll で自分のイベントだけを受け取る', async (_, connect) => {
  const app = createApp()
  const call = await connect(app, 'alice')

  // 使えない届け方と、poll できないイベントは一覧に出さない。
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
  const { bridge, todo } = createApp()
  const { cursor } = await bridge.poll(target, authOf('alice'))
  for (const title of ['1', '2']) await todo.emit({ data: { owner: 'alice', title } })
  const page = await bridge.poll({ ...target, cursor, maxEvents: 1 }, authOf('alice'))
  expect(page).toMatchObject({ events: [{ data: { title: '1' } }], hasMore: true })
})

it('maxAgeMs: 古いイベントを飛ばし、取りこぼしがあることを知らせる', async () => {
  const { bridge, todo } = createApp()
  const { cursor } = await bridge.poll(target, authOf('alice'))
  await todo.emit({ data: { owner: 'alice', title: '古い' } })
  await new Promise((resolve) => setTimeout(resolve, 30))
  const result = await bridge.poll({ ...target, cursor, maxAgeMs: 5 }, authOf('alice'))
  expect(result).toMatchObject({ events: [], truncated: true })
})

it.each([
  ['存在しないイベント', { name: 'missing' }],
  ['イベントに合わない引数', { name: 'todo.created', arguments: { project: 1 } }],
  ['ツールにない引数', { ...target, authInfo: authOf('alice') }],
])('エージェントには失敗を理由つきで返す: %s', async (_, args) => {
  const agent = await createApp().agentOf('mallory')
  const result = await agent.callTool({ name: 'events_poll', arguments: args })
  expect(result).toMatchObject({
    isError: true,
    content: [{ type: 'text', text: expect.stringMatching(/.+/) }],
  })
})

// 型チェックで確かめる。エラーにならなくなれば typecheck が失敗する。
it('modes は poll だけを書ける', () => {
  const fetch = async () => new Response()
  // @ts-expect-error 空にはできない
  createEventsBridge({ modes: [], fetch })
  // @ts-expect-error 同じものを 2 回は書けない
  createEventsBridge({ modes: ['poll', 'poll'], fetch })
  // @ts-expect-error push はまだない
  createEventsBridge({ modes: ['push'], fetch })
})
