import { mkdtempSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve, type ServerType } from '@hono/node-server'
import { createMuseConnector } from '@mcp-events-polyfill/muse-connector'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp } from './app'
import { openList, type List } from './list'
import { createMuseConnectors } from './muse'

vi.mock('@mcp-events-polyfill/muse-connector')

const info = { name: 'agent', version: '1' }
const members = new Map([
  ['alice-token', 'alice'],
  ['bob-token', 'bob'],
])
/** アリスの Muse に届いたメッセージ。 */
let told: string[]
let isAsleep: boolean
let directory: string
let list: List
let createConnector: ReturnType<typeof createMuseConnectors>['createConnector']
let server: ServerType
let origin: string
let agents: Client[]

async function start() {
  list = openList(join(directory, 'list.jsonl'))
  const app = createApp({
    members,
    list,
    createConnector,
  })
  server = await new Promise((resolve) => {
    const starting = serve({ fetch: app.fetch, port: 0 }, () => resolve(starting))
  })
  origin = `http://localhost:${(server.address() as AddressInfo).port}`
}

function stop() {
  server.close()
  list.close()
}

beforeEach(async () => {
  told = []
  isAsleep = false
  vi.mocked(createMuseConnector).mockReturnValue({
    async sendMessage({ text }) {
      if (isAsleep) throw new Error('asleep')
      told.push(text)
    },
  })
  directory = mkdtempSync(join(tmpdir(), 'shopping-list-'))
  const pairings = join(directory, 'muse.jsonl')
  writeFileSync(pairings, '{ "alice": {} }')
  createConnector = createMuseConnectors(pairings).createConnector
  agents = []
  await start()
})
afterEach(async () => {
  vi.useRealTimers()
  vi.mocked(createMuseConnector).mockReset()
  await Promise.all(agents.map((agent) => agent.close()))
  stop()
})

async function connect(agent = new Client(info), token = 'alice-token') {
  agents.push(agent)
  const requestInit = { headers: { Authorization: `Bearer ${token}` } }
  await agent.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin), { requestInit }))
  return async (name: string, args: Record<string, unknown> = {}) => {
    const { isError, content } = await agent.callTool({ name, arguments: args })
    const { text } = (content as { text: string }[])[0]!
    if (isError) throw new Error(text)
    return JSON.parse(text)
  }
}

/** ボブがブラウザで開き、フォームを送る。 */
function browse(path: string, fields?: Record<string, string>, headers: HeadersInit = {}) {
  return fetch(new URL(path, origin), {
    ...(fields && { method: 'POST', body: new URLSearchParams(fields) }),
    headers: { Authorization: `Basic ${btoa('bob:bob-token')}`, Origin: origin, ...headers },
  })
}

it('MCP Events に対応したエージェントには、ほかの人が足したものだけが push で届く', async () => {
  const events = new EventsClientExtension()
  const call = await connect(
    new Client(info, { versionNegotiation: { mode: 'auto' }, extensions: [events] }),
  )
  const [offered] = (await events.list()).events
  expect(offered).toMatchObject({ name: 'item.added', delivery: ['push'] })
  const subscription = await events.subscribe({ name: 'item.added' })
  await call('shopping_list_add', { name: '卵' })
  await browse('/items', { name: '牛乳' })
  const { value } = await subscription[Symbol.asyncIterator]().next()
  expect(value.data).toEqual({ name: '牛乳', addedBy: 'bob' })
})

it('対応していないエージェントには、ツールで購読するとメッセージが届き、中身を読める', async () => {
  const call = await connect()
  await call('events_subscribe', { name: 'item.added' })
  await call('shopping_list_add', { name: '卵' })
  await browse('/items', { name: '牛乳' })
  await vi.waitFor(() => expect(told).toHaveLength(1))
  const id = /evt_\w+/.exec(told[0]!)![0]
  expect(await call('events_read_by_id', { id })).toMatchObject({
    data: { name: '牛乳', addedBy: 'bob' },
  })
})

it('Muse が眠っていたら、起きるころに送り直す', async () => {
  isAsleep = true
  vi.spyOn(console, 'error').mockReturnValue()
  const call = await connect()
  await call('events_subscribe', { name: 'item.added' })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await browse('/items', { name: '牛乳' })
  await vi.waitUntil(() => vi.mocked(createMuseConnector).mock.calls.length === 1)
  isAsleep = false
  await vi.advanceTimersByTimeAsync(30_000)
  vi.useRealTimers()
  expect(told).toHaveLength(1)
})

it('Muse を登録していない人が購読すると、登録するよう伝える', async () => {
  const call = await connect(new Client(info), 'bob-token')
  await expect(call('events_subscribe', { name: 'item.added' })).rejects.toThrow('Add your Muse')
})

it('画面で足し、完了にし、未完に戻し、消せる。サーバーを再起動しても残る', async () => {
  expect(await (await browse('/items', { name: '牛乳' })).text()).toContain('牛乳')
  await browse('/items/1/done', {})
  stop()
  await start()
  const call = await connect()
  const milk = { id: 1, name: '牛乳', addedBy: 'bob', done: true }
  expect(await call('shopping_list_show')).toEqual([milk])
  await browse('/items/1/undone', {})
  expect(await call('shopping_list_show')).toEqual([{ ...milk, done: false }])
  expect(await (await browse('/items/1/remove', {})).text()).not.toContain('牛乳')
})

it('エージェントからも、完了にし、消せる', async () => {
  const call = await connect()
  await call('shopping_list_add', { name: '卵' })
  expect(await call('shopping_list_set_done', { id: 1, done: true })).toMatchObject([
    { done: true },
  ])
  expect(await call('shopping_list_remove', { id: 1 })).toEqual([])
})

it('家族でなければ、画面もツールも使えない', async () => {
  const mallory = { Authorization: `Basic ${btoa('bob:mallory-token')}` }
  expect((await browse('/', undefined, mallory)).status).toBe(401)
  await expect(connect(new Client(info), 'mallory-token')).rejects.toThrow()
})

it('ほかのサイトから、ログイン中の人のふりをして送ることはできない', async () => {
  const response = await browse('/items', { name: '毒' }, { Origin: 'https://evil.example' })
  expect(response.status).toBe(403)
})
