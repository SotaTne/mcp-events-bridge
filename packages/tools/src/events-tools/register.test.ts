import { Client } from '@modelcontextprotocol/client'
import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server'
import { describe, expect, it, vi } from 'vitest'
import type { AnyEventsBridge } from '../bridge/types'
import { createEventsToolDefinitions, registerEventsTools } from './register'

const target = { name: 'todo.created', arguments: { project: '仕事' } }
const pollParams = { ...target, cursor: '0', maxAgeMs: 1, maxEvents: 2 }
const page = { events: [], cursor: '1' }
const listed = { events: [] }
const subscribed = { name: 'todo.created', refreshBefore: null }
const current = {
  now: '2026-01-01T00:50:00.000Z',
  subscriptions: [
    { ...target, delivery: 'push', createdAt: '2026-01-01T00:00:00.000Z', refreshBefore: null },
  ],
}
/** What the bridge says. An agent sees only what is its own. */
const answered = {
  ...current,
  destination: 'codex',
  subscriptions: ['codex', 'muse', null].map((destination) => ({
    ...current.subscriptions[0]!,
    destination,
  })),
}
const stored = { refId: 'evt_1', name: 'todo.created', data: { title: '牛乳' } }

const listing = () => ({ list: vi.fn(async () => listed) })
const polling = () => ({ poll: vi.fn(async () => page) })
const subscribing = () => ({
  subscribe: vi.fn(async () => subscribed),
  unsubscribe: vi.fn(async () => {}),
  status: vi.fn(async (): Promise<object> => answered),
  read: vi.fn(async () => stored),
})

/** An agent that can only call tools, connected to a server with those of the bridge. */
async function connectAgent(bridge: object) {
  const server = new McpServer({ name: 'todo', version: '1' })
  registerEventsTools(server, bridge as AnyEventsBridge)
  const agent = new Client({ name: 'agent', version: '1' })
  const [agentSide, serverSide] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(serverSide), agent.connect(agentSide)])
  return agent
}

it.each([
  ['poll だけ', { ...listing(), ...polling() }, ['events_list', 'events_poll']],
  [
    '購読だけ',
    { ...listing(), ...subscribing() },
    ['events_list', 'events_subscribe', 'events_status', 'events_unsubscribe', 'events_read_by_id'],
  ],
  [
    '両方',
    { ...listing(), ...polling(), ...subscribing() },
    [
      'events_list',
      'events_poll',
      'events_subscribe',
      'events_status',
      'events_unsubscribe',
      'events_read_by_id',
    ],
  ],
])('Bridge が使えるツールだけを見せる: %s', async (_, bridge, names) => {
  const { tools } = await (await connectAgent(bridge)).listTools()
  expect(tools.map(({ name }) => name)).toEqual(names)
})

it('MCP Events に対応したエージェントには、受け取り始めるツールで、そちらを使うよう勧める', async () => {
  const bridge = { ...listing(), ...polling(), ...subscribing() }
  const { tools } = await (await connectAgent(bridge)).listTools()
  const advising = tools.filter(({ description }) =>
    description?.includes('If you can receive MCP Events without these tools, do that instead.'),
  )
  expect(advising.map(({ name }) => name)).toEqual(['events_poll', 'events_subscribe'])
})

describe.each<[string, keyof AnyEventsBridge, Record<string, unknown>, unknown, unknown]>([
  ['events_list', 'list', {}, undefined, listed],
  ['events_poll', 'poll', pollParams, pollParams, page],
  ['events_subscribe', 'subscribe', target, target, current],
  ['events_status', 'status', {}, undefined, current],
  [
    'events_unsubscribe',
    'unsubscribe',
    target,
    target,
    { name: 'todo.created', status: 'unsubscribed' },
  ],
  ['events_read_by_id', 'read', { id: 'evt_1' }, 'evt_1', stored],
])('%s', (tool, operation, args, passed, answer) => {
  const createBridge = () => ({ ...listing(), ...polling(), ...subscribing() })
  type Operation = keyof ReturnType<typeof createBridge>

  it('Bridge に頼み、答えを文字でもデータでも返す', async () => {
    const bridge = createBridge()
    const agent = await connectAgent(bridge)
    const result = await agent.callTool({ name: tool, arguments: args })
    expect(result.structuredContent).toEqual(answer)
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(answer) }])
    expect((bridge[operation as Operation].mock.calls as unknown[][])[0]![0]).toEqual(passed)
  })

  it('知らない引数があれば、Bridge に頼まず、理由を伝える', async () => {
    const bridge = createBridge()
    const agent = await connectAgent(bridge)
    const result = await agent.callTool({ name: tool, arguments: { ...args, authInfo: 'bob' } })
    expect(result).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining('additional properties') }],
    })
    expect(bridge[operation as Operation]).not.toHaveBeenCalled()
  })

  // destination を渡して、本人の別の会話の購読を閉じることも、これでできない。
  it.each([
    ['知らない引数', { ...args, destination: 'muse' }, 'additional properties'],
    ['型の違う引数', { ...args, name: 1, id: 1 }, 'Invalid arguments'],
  ])('引数を確かめないフレームワークから呼ばれても、%sは断る', async (_, wrong, reason) => {
    const bridge = createBridge()
    const tools = createEventsToolDefinitions(bridge as unknown as AnyEventsBridge)
    const { execute } = tools.find(({ name }) => name === tool)!
    await expect(execute(wrong, undefined)).rejects.toThrow(reason)
    expect(bridge[operation as Operation]).not.toHaveBeenCalled()
  })

  it('断られたら、理由を伝える', async () => {
    const bridge = createBridge()
    vi.mocked<() => Promise<unknown>>(bridge[operation as Operation]).mockRejectedValue(
      new Error('Not allowed'),
    )
    const result = await (await connectAgent(bridge)).callTool({ name: tool, arguments: args })
    expect(result).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: 'Not allowed' }],
    })
  })
})

it.each(['events_subscribe', 'events_status', 'events_unsubscribe'])(
  '%s は、エージェントのクライアントが付けた _meta も渡す。どの会話かがわかる',
  async (name) => {
    const bridge = { ...listing(), ...subscribing() }
    const agent = await connectAgent(bridge)
    const _meta = { 'example.com/thread': '1' }
    await agent.callTool({ name, arguments: name === 'events_status' ? {} : target, _meta })
    const { subscribe, status, unsubscribe } = bridge
    const calls = [subscribe, status, unsubscribe].flatMap(({ mock }) => mock.calls as unknown[][])
    expect(calls).not.toEqual([])
    for (const call of calls) expect(call.at(-1)).toMatchObject(_meta)
  },
)

it('購読したら、今ある購読をすべて答える。二重にしていれば、その場でわかる', async () => {
  const bridge = subscribing()
  const everything = { ...current.subscriptions[0]!, arguments: {} }
  const both = { ...current, subscriptions: [everything, ...current.subscriptions] }
  const inCodex = both.subscriptions.map((it) => ({ ...it, destination: 'codex' }))
  bridge.subscribe.mockImplementation(async () => {
    bridge.status.mockResolvedValue({ ...answered, subscriptions: inCodex })
    return subscribed
  })
  const agent = await connectAgent({ ...listing(), ...bridge })
  const result = await agent.callTool({ name: 'events_subscribe', arguments: target })
  expect(result.structuredContent).toEqual(both)
})
