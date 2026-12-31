import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import {
  EventsClientExtension,
  type EventSubscription,
} from '@modelcontextprotocol/client/ext/events'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createTestHarness } from 'wrangler'

const server = createTestHarness({
  workers: [
    {
      configPath: 'wrangler.jsonc',
      secrets: {
        MEMBERS: '{"alice-token":"alice","bob-token":"bob"}',
        WEBHOOK_MASTER_SECRET: 'a-master-secret-of-32-characters',
      },
    },
  ],
})
let url: URL
const realFetch = fetch

beforeAll(async () => {
  ;({ url } = await server.listen())
}, 30_000)
afterAll(() => server.close())
afterEach(() => vi.unstubAllGlobals())

/** MCP Events を知らず、普通のツールを呼ぶだけのエージェント。 */
async function connectAgentOf(member: string) {
  const agent = new Client({ name: 'agent', version: '1' })
  await agent.connect(
    new StreamableHTTPClientTransport(new URL('/mcp/polyfill', url), {
      requestInit: { headers: { Authorization: `Bearer ${member}-token` } },
    }),
  )
  return async (name: string, args: Record<string, unknown> = {}) => {
    const { isError, content } = await agent.callTool({ name, arguments: args })
    const text = (content as { text: string }[])[0]!.text
    if (isError) throw new Error(text)
    return JSON.parse(text)
  }
}

/** MCP Events に対応したエージェント。dots は webhook で受け取る。 */
async function connectEventsAgentOf(member: string) {
  const events = new EventsClientExtension({
    webhook: { url: 'https://agent.example/callback' },
  })
  const receive = events.createWebhookHandler()
  vi.stubGlobal('fetch', (input: RequestInfo, init?: RequestInit) => {
    const request = new Request(input, init)
    return request.url === 'https://agent.example/callback' ? receive(request) : realFetch(request)
  })
  const agent = new Client(
    { name: 'events-agent', version: '1' },
    { versionNegotiation: { mode: 'auto' }, extensions: [events] },
  )
  await agent.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', url), {
      requestInit: { headers: { Authorization: `Bearer ${member}-token` } },
    }),
  )
  return { agent, events }
}

/** ブラウザと同じように、フォームを送ってページを読む。 */
function openBrowser() {
  let cookie = ''
  const request = (path: string, init?: RequestInit) =>
    fetch(new URL(path, url), {
      redirect: 'manual',
      ...init,
      headers: { Cookie: cookie, Origin: url.origin },
    })
  return {
    read: async (path: string) => (await request(path)).text(),
    async submit(path: string, fields: Record<string, string> = {}) {
      const response = await request(path, { method: 'POST', body: new URLSearchParams(fields) })
      cookie = response.headers.get('Set-Cookie')?.split(';')[0] ?? cookie
      return response
    },
  }
}

async function signIn(member: string) {
  const browser = openBrowser()
  await browser.submit('/login', { token: `${member}-token` })
  return browser
}

it('家族が画面から足すと、購読した人のエージェントに知らせが届き、何が足されたかを読める', async () => {
  const callAsAlice = await connectAgentOf('alice')
  const [alice, bob] = [await signIn('alice'), await signIn('bob')]
  /** 届いた知らせから読めるもの。新しい順。 */
  const told = async () => {
    const ids = [...(await alice.read('/')).matchAll(/id=(evt_\w+)/g)].map(([, id]) => id)
    const events = await Promise.all(ids.map((id) => callAsAlice('events_read_by_id', { id })))
    return events.map(({ data }) => data)
  }
  const milk = { name: '牛乳', addedBy: 'bob' }
  const bread = { name: 'パン', addedBy: 'bob' }

  await callAsAlice('events_subscribe', { name: 'item.added' })
  await bob.submit('/items', { name: '牛乳' })
  await vi.waitFor(async () => expect(await told()).toEqual([milk]))
  expect(await alice.read('/')).toContain('牛乳')

  // 自分で足したものと、すでにあるものは知らせない。
  await callAsAlice('shopping_list_add', { name: '卵' })
  await bob.submit('/items', { name: '牛乳' })
  await bob.submit('/items/remove', { name: '牛乳' })
  await bob.submit('/items', { name: 'パン' })
  await vi.waitFor(async () => expect(await told()).toContainEqual(bread))
  expect(await told()).toEqual([bread, milk])
  expect(await callAsAlice('shopping_list_show')).toEqual({
    items: [{ name: '卵', addedBy: 'alice' }, bread],
  })
})

it('エージェントが購読したものを設定画面で見つけて、止められる', async () => {
  const callAsBob = await connectAgentOf('bob')
  const bob = await signIn('bob')
  await callAsBob('events_subscribe', { name: 'item.added' })
  const target = JSON.stringify({ name: 'item.added', arguments: {} })
  expect(await bob.read('/settings')).toContain(target.replaceAll('"', '&quot;'))
  await bob.submit('/subscriptions/stop', { target })
  expect(await callAsBob('events_status')).toMatchObject({ subscriptions: [] })
})

it('家族でなければ、画面もツールも使えない', async () => {
  const mallory = openBrowser()
  expect((await mallory.submit('/login', { token: 'mallory-token' })).status).toBe(401)
  expect((await mallory.submit('/items', { name: '毒' })).headers.get('Location')).toBe('/login')
  await expect(connectAgentOf('mallory')).rejects.toThrow()
})

it('ほかのサイトから、ログイン中の人のふりをして送ることはできない', async () => {
  const response = await fetch(new URL('/items', url), {
    method: 'POST',
    headers: { Cookie: 'token=alice-token', Origin: 'https://evil.example' },
    body: new URLSearchParams({ name: '毒' }),
  })
  expect(response.status).toBe(403)
})

/** 誰も使わない間に Workers が片付けたときと同じように、メモリの中身を消す。保存したものは残る。 */
async function forgetMemory() {
  await server.update((options) => ({ ...options }))
  ;({ url } = await server.listen())
}

const watermelon = { name: 'スイカ', addedBy: 'bob' }

describe('MCP Events に対応したエージェントは、そのまま受け取れる', () => {
  it('webhook: 休んでいた後に足されても届く。購読のツールは見せない', async () => {
    const { agent, events } = await connectEventsAgentOf('alice')
    const bob = await signIn('bob')
    const subscription = await events.subscribe({ name: 'item.added', delivery: 'webhook' })
    await forgetMemory()
    await bob.submit('/items', { name: 'スイカ' })
    expect(await firstOf(subscription)).toEqual(watermelon)
    const { tools } = await agent.listTools()
    expect(tools.map(({ name }) => name).filter((name) => name.startsWith('events_'))).toEqual([])
    await bob.submit('/items/remove', { name: 'スイカ' })
    await agent.close()
  })

  it('push: つなぎ直すと、切れていた間に足されたものも届く', async () => {
    const { agent, events } = await connectEventsAgentOf('alice')
    const bob = await signIn('bob')
    const target = { name: 'item.added', delivery: 'push' } as const
    const before = await events.subscribe(target)
    await before.cancel()
    await bob.submit('/items', { name: 'スイカ' })
    expect(await firstOf(await events.subscribe({ ...target, cursor: before.cursor }))).toEqual(
      watermelon,
    )
    await bob.submit('/items/remove', { name: 'スイカ' })
    await agent.close()
  })
})

it('poll: 間が空いて Workers が休んでいても、前に見た所の続きから読める', async () => {
  const callAsAlice = await connectAgentOf('alice')
  const bob = await signIn('bob')
  const { cursor } = await callAsAlice('events_poll', { name: 'item.added' })
  await bob.submit('/items', { name: 'スイカ' })
  await callAsAlice('shopping_list_add', { name: 'みかん' })
  await forgetMemory()
  const { events } = await callAsAlice('events_poll', { name: 'item.added', cursor })
  expect(events).toMatchObject([{ data: watermelon }])
})

async function firstOf(subscription: EventSubscription) {
  for await (const { data } of subscription) return data
}
