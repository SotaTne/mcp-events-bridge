import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { createTestHarness } from 'wrangler'

const secrets = { MEMBERS: '{"alice-token":"alice","bob-token":"bob"}' }
const server = createTestHarness({ workers: [{ configPath: 'wrangler.jsonc', secrets }] })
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
  return text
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
  const show = async () => JSON.parse(await call('shopping_list_show'))
  expect(await (await browse('/add', { name: '牛乳' })).text()).toContain('牛乳')
  const [milk] = await show()
  expect(milk).toMatchObject({ name: '牛乳', addedBy: 'bob', done: false })
  await browse(`/toggle/${milk.id}`, {})
  expect(await show()).toEqual([{ ...milk, done: true }])
  await browse(`/toggle/${milk.id}`, {})
  expect(await show()).toEqual([milk])
  expect(await (await browse(`/remove/${milk.id}`, {})).text()).not.toContain('牛乳')
})

const poll = async (args: { cursor?: string; maxEvents?: number } = {}) =>
  JSON.parse(await call('events_poll', { name: 'item.added', ...args }))

it('休んでいた間があっても、ほかの人が足したものだけを続きから読める', async () => {
  const { cursor } = await poll()
  await browse('/add', { name: 'スイカ' })
  await call('shopping_list_add', { name: 'みかん' })
  await forgetMemory()
  const { events } = await poll({ cursor })
  expect(events).toMatchObject([{ data: { name: 'スイカ', addedBy: 'bob' } }])
})

it('たくさん足されていても、分けて全部読める', async () => {
  const { cursor } = await poll()
  await browse('/add', { name: '卵' })
  await browse('/add', { name: 'パン' })
  const first = await poll({ cursor, maxEvents: 1 })
  expect(first).toMatchObject({ events: [{ data: { name: '卵' } }], hasMore: true })
  const second = await poll({ cursor: first.cursor, maxEvents: 1 })
  expect(second).toMatchObject({ events: [{ data: { name: 'パン' } }], hasMore: false })
})

it('家族でなければ、画面もツールも使えない', async () => {
  const mallory = { Authorization: `Basic ${btoa('bob:mallory-token')}` }
  expect((await browse('/', undefined, mallory)).status).toBe(401)
  await expect(connect(new Client(info), 'mallory-token')).rejects.toThrow()
  // JavaScript のどのオブジェクトにもある名前。
  await expect(connect(new Client(info), 'toString')).rejects.toThrow()
})

it('ほかのサイトから、ログイン中の人のふりをして送ることはできない', async () => {
  const response = await browse('/add', { name: '毒' }, { Origin: 'https://evil.example' })
  expect(response.status).toBe(403)
})
