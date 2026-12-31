import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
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

beforeAll(async () => {
  ;({ url } = await server.listen())
}, 30_000)
afterAll(() => server.close())

const headersOf = (member: string) => ({ Authorization: `Bearer ${member}-token` })

/** MCP Events を知らず、普通のツールを呼ぶだけのエージェント。 */
async function connectAgentOf(member: string) {
  const agent = new Client({ name: 'agent', version: '1' })
  await agent.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', url), {
      requestInit: { headers: headersOf(member) },
    }),
  )
  return async (name: string, args: Record<string, unknown> = {}) => {
    const { isError, content } = await agent.callTool({ name, arguments: args })
    const text = (content as { text: string }[])[0]!.text
    if (isError) throw new Error(text)
    return JSON.parse(text)
  }
}

async function homeOf(member: string) {
  const response = await fetch(new URL('/api/home', url), { headers: headersOf(member) })
  return (await response.json()) as { items: unknown[]; notifications: string[] }
}

const add = (member: string, name: string) =>
  fetch(new URL('/api/items', url), {
    method: 'POST',
    headers: headersOf(member),
    body: JSON.stringify({ name }),
  })

it('家族が画面から足すと、購読した人のエージェントに知らせが届き、何が足されたかを読める', async () => {
  const callAsAlice = await connectAgentOf('alice')
  /** 届いた知らせから読めるもの。新しい順。 */
  const told = async () => {
    const { notifications } = await homeOf('alice')
    const ids = notifications.map((text) => /id=(\S+)/.exec(text)![1])
    const events = await Promise.all(ids.map((id) => callAsAlice('events_read_by_id', { id })))
    return events.map(({ data }) => data)
  }
  const milk = { name: '牛乳', addedBy: 'bob' }
  const bread = { name: 'パン', addedBy: 'bob' }

  await callAsAlice('events_subscribe', { name: 'item.added' })
  await add('bob', '牛乳')
  await vi.waitFor(async () => expect(await told()).toEqual([milk]))
  expect(await callAsAlice('shopping_list_show')).toEqual({ items: [milk] })

  // 自分で足したものと、すでにあるものは知らせない。
  await callAsAlice('shopping_list_add', { name: '卵' })
  await add('bob', '牛乳')
  await callAsAlice('shopping_list_remove', { name: '牛乳' })
  await add('bob', 'パン')
  await vi.waitFor(async () => expect(await told()).toContainEqual(bread))
  expect(await told()).toEqual([bread, milk])
  expect((await homeOf('bob')).items).toEqual([{ name: '卵', addedBy: 'alice' }, bread])
})

it('家族でなければ、リストは見られない', async () => {
  const response = await fetch(new URL('/api/home', url), { headers: headersOf('mallory') })
  expect(response.status).toBe(401)
})
