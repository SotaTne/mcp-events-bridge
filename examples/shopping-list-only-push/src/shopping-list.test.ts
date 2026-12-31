import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve, type ServerType } from '@hono/node-server'
import type { Connector, UnsentMessage } from '@mcp-events-polyfill/tools'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp } from './app'
import { createList } from './list'

const info = { name: 'agent', version: '1' }
const members = new Map([
  ['alice-token', 'alice'],
  ['bob-token', 'bob'],
])
/** アリスのエージェントに届いたメッセージ。 */
let told: string[]
let unsent: UnsentMessage[]
let sendMessage: Connector['sendMessage']
let file: string
let server: ServerType
let origin: string
let agents: Client[]

async function start() {
  const app = createApp({
    members,
    list: createList(file),
    createConnector: () => ({ sendMessage: (message) => sendMessage(message) }),
    onNotifyFail: (_, message) => void unsent.push(message),
  })
  server = await new Promise((resolve) => {
    const starting = serve({ fetch: app.fetch, port: 0 }, () => resolve(starting))
  })
  origin = `http://localhost:${(server.address() as AddressInfo).port}`
}

beforeEach(async () => {
  told = []
  unsent = []
  sendMessage = ({ text }) => void told.push(text)
  file = join(mkdtempSync(join(tmpdir(), 'shopping-list-')), 'list.json')
  agents = []
  await start()
})
afterEach(async () => {
  await Promise.all(agents.map((agent) => agent.close()))
  server.close()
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

it('メッセージを送れなければ、後で送り直せるように知らせる', async () => {
  sendMessage = () => Promise.reject(new Error('asleep'))
  const call = await connect()
  await call('events_subscribe', { name: 'item.added' })
  await browse('/items', { name: '牛乳' })
  await vi.waitFor(() => expect(unsent).toMatchObject([{ principal: 'alice' }]))
})

it('画面で足し、完了にし、未完に戻し、消せる。サーバーを再起動しても残る', async () => {
  expect(await (await browse('/items', { name: '牛乳' })).text()).toContain('牛乳')
  await browse('/items/1/done', {})
  server.close()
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
