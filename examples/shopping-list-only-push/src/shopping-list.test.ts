import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMuseConnector } from '@mcp-events-polyfill/muse-connector'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'

vi.mock('@mcp-events-polyfill/muse-connector', () => ({
  createMuseConnector: vi.fn(),
  refreshMusePairing: async () => ({ accessToken: 'new' }),
}))

const origin = 'http://localhost:18787'
const info = { name: 'agent', version: '1' }
/** アリスの Muse に届いたメッセージ。 */
let told: string[]
let isAsleep: boolean
let agents: Client[]

beforeAll(async () => {
  process.chdir(mkdtempSync(join(tmpdir(), 'shopping-list-')))
  writeFileSync('muse.jsonl', '{ "alice": { "accessToken": "old" } }')
  vi.stubEnv('MEMBERS', '{"alice-token":"alice","bob-token":"bob"}')
  vi.stubEnv('PORT', '18787')
  await import('./server')
})
beforeEach(() => {
  told = []
  isAsleep = false
  agents = []
  vi.mocked(createMuseConnector)
    .mockReset()
    .mockReturnValue({
      async sendMessage({ text }) {
        if (isAsleep) throw new Error('asleep')
        told.push(text)
      },
    })
})
afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(agents.map((agent) => agent.close()))
})

async function connect(agent = new Client(info), token = 'alice-token') {
  agents.push(agent)
  const requestInit = { headers: { Authorization: `Bearer ${token}` } }
  await agent.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin), { requestInit }))
  return async (name: string, args: Record<string, unknown> = {}) => {
    const { isError, content } = await agent.callTool({ name, arguments: args })
    const { text } = (content as { text: string }[])[0]!
    if (isError) throw new Error(text)
    return text
  }
}

/** ボブがブラウザで開き、フォームを送る。 */
function browse(path: string, fields?: Record<string, string>, headers = {}) {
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
  await browse('/add', { name: '牛乳' })
  const { value } = await subscription[Symbol.asyncIterator]().next()
  expect(value.data).toEqual({ name: '牛乳', addedBy: 'bob' })
})

it('対応していないエージェントには、ツールで購読すると Muse に届き、中身を読める', async () => {
  const call = await connect()
  await call('events_subscribe', { name: 'item.added' })
  await call('shopping_list_add', { name: '卵' })
  await browse('/add', { name: '牛乳' })
  await vi.waitFor(() => expect(told).toHaveLength(1))
  expect(createMuseConnector).toHaveBeenCalledWith({ accessToken: 'new' })
  const id = /evt_\w+/.exec(told[0]!)![0]
  expect(JSON.parse(await call('events_read_by_id', { id }))).toMatchObject({
    data: { name: '牛乳', addedBy: 'bob' },
  })
})

it('Muse が眠っていたら、起きるころに送り直す', async () => {
  isAsleep = true
  vi.spyOn(console, 'error').mockReturnValue()
  const call = await connect()
  await call('events_subscribe', { name: 'item.added' })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await browse('/add', { name: '牛乳' })
  await vi.waitUntil(() => vi.mocked(createMuseConnector).mock.calls.length === 1)
  isAsleep = false
  await vi.advanceTimersByTimeAsync(30_000)
  expect(told).toHaveLength(1)
})

it('Muse をつないでいない人が購読すると、サーバーの持ち主が設定するものだと伝える', async () => {
  const call = await connect(new Client(info), 'bob-token')
  await expect(call('events_subscribe', { name: 'item.added' })).rejects.toThrow(
    'owner of the server',
  )
})

it('画面で足し、完了にし、未完に戻し、消せて、ファイルに残る', async () => {
  const call = await connect()
  const find = async () =>
    JSON.parse(await call('shopping_list_show')).find(({ name }: { name: string }) => name === '桃')
  expect(await (await browse('/add', { name: '桃' })).text()).toContain('桃')
  const peach = await find()
  expect(peach).toMatchObject({ addedBy: 'bob', done: false })
  expect(readFileSync('list.jsonl', 'utf8')).toContain('桃')
  await browse(`/toggle/${peach.id}`, {})
  expect(await find()).toEqual({ ...peach, done: true })
  await browse(`/toggle/${peach.id}`, {})
  expect(await find()).toEqual(peach)
  expect(await (await browse(`/remove/${peach.id}`, {})).text()).not.toContain('桃')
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
