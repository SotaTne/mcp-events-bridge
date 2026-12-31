import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import {
  EventsClientExtension,
  type EventSubscription,
} from '@modelcontextprotocol/client/ext/events'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createTestHarness } from 'wrangler'

const secrets = {
  MEMBERS: '{"alice-token":"alice","bob-token":"bob"}',
  WEBHOOK_MASTER_SECRET: 'a-master-secret-of-32-characters',
  MUSE_PAIRINGS: '{}',
}
const server = createTestHarness({ workers: [{ configPath: 'wrangler.jsonc', secrets }] })
const realFetch = fetch
const info = { name: 'agent', version: '1' }
let url: URL
let agent: Client

beforeAll(async () => void ({ url } = await server.listen()), 30_000)
afterAll(() => server.close())
beforeEach(async () => {
  agent = new Client(info)
  await connect(agent)
})
afterEach(async () => {
  await agent.close()
  vi.unstubAllGlobals()
})

const connect = (client: Client, token = 'alice-token') =>
  client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', url), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  )

async function call(name: string, args: Record<string, unknown> = {}) {
  const { isError, content } = await agent.callTool({ name, arguments: args })
  const { text } = (content as { text: string }[])[0]!
  if (isError) throw new Error(text)
  return JSON.parse(text)
}

/** MCP Events に対応したエージェント。dots は webhook で受け取る。 */
async function connectWithEvents() {
  const callback = 'https://agent.example/callback'
  const events = new EventsClientExtension({ webhook: { url: callback } })
  const receive = events.createWebhookHandler()
  vi.stubGlobal('fetch', (input: RequestInfo, init?: RequestInit) => {
    const request = new Request(input, init)
    return request.url === callback ? receive(request) : realFetch(request)
  })
  await agent.close()
  agent = new Client(info, { versionNegotiation: { mode: 'auto' }, extensions: [events] })
  await connect(agent)
  return events
}

async function firstOf(subscription: EventSubscription) {
  for await (const { data } of subscription) return data
}

/** ボブがブラウザで開き、フォームを送る。 */
function browse(path: string, fields?: Record<string, string>, headers: HeadersInit = {}) {
  return fetch(new URL(path, url), {
    ...(fields && { method: 'POST', body: new URLSearchParams(fields) }),
    headers: { Authorization: `Basic ${btoa('bob:bob-token')}`, Origin: url.origin, ...headers },
  })
}

/** 誰も使わない間に Workers が片付けたときと同じように、メモリの中身を消す。保存したものは残る。 */
async function forgetMemory() {
  await server.update((options) => ({ ...options }))
  ;({ url } = await server.listen())
}

it('画面で足し、完了にし、未完に戻し、消せる', async () => {
  expect(await (await browse('/items', { name: '牛乳' })).text()).toContain('牛乳')
  const [milk] = await call('shopping_list_show')
  expect(milk).toMatchObject({ name: '牛乳', addedBy: 'bob', done: false })
  await browse(`/items/${milk.id}/done`, {})
  expect(await call('shopping_list_show')).toEqual([{ ...milk, done: true }])
  await browse(`/items/${milk.id}/undone`, {})
  expect(await call('shopping_list_show')).toEqual([milk])
  expect(await (await browse(`/items/${milk.id}/remove`, {})).text()).not.toContain('牛乳')
})

it('エージェントからも、足し、完了にし、消せる', async () => {
  const [{ id }] = await call('shopping_list_add', { name: '卵' })
  expect(await call('shopping_list_set_done', { id, done: true })).toMatchObject([{ done: true }])
  expect(await call('shopping_list_remove', { id })).toEqual([])
})

it('poll: 間が空いても、ほかの人が足したものを続きから読める', async () => {
  const { cursor } = await call('events_poll', { name: 'item.added' })
  await browse('/items', { name: 'スイカ' })
  await call('shopping_list_add', { name: 'みかん' })
  await forgetMemory()
  const { events } = await call('events_poll', { name: 'item.added', cursor })
  expect(events).toMatchObject([{ data: { name: 'スイカ', addedBy: 'bob' } }])
})

it('知らせる先がない人が購読すると、poll を使うよう伝える', async () => {
  await expect(call('events_subscribe', { name: 'item.added' })).rejects.toThrow('events_poll')
})

it('MCP Events の webhook: 休んでいた後に足されても届く', async () => {
  const events = await connectWithEvents()
  const subscription = await events.subscribe({ name: 'item.added', delivery: 'webhook' })
  await forgetMemory()
  await browse('/items', { name: 'ぶどう' })
  expect(await firstOf(subscription)).toEqual({ name: 'ぶどう', addedBy: 'bob' })
})

it('MCP Events の push: つなぎ直すと、切れていた間に足されたものも届く', async () => {
  const events = await connectWithEvents()
  const target = { name: 'item.added', delivery: 'push' } as const
  const before = await events.subscribe(target)
  await before.cancel()
  await browse('/items', { name: 'もも' })
  const after = await events.subscribe({ ...target, cursor: before.cursor })
  expect(await firstOf(after)).toEqual({ name: 'もも', addedBy: 'bob' })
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
