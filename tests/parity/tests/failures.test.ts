import { expect, it } from 'vitest'
import { startServer } from '../app/server'
import { eventually, everyWay, titlesUntil, wait, waysOf } from '../app/ways'

it.concurrent.each(waysOf('push', 'webhook'))(
  '11 最初の購読で 503 が返っても、購読できる: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    server.failNext()
    await agent.subscribe('todo.created')
    const attempts = () => server.requests.filter((method) => /stream|subscribe/.test(method))
    await eventually(() => expect(attempts()).toHaveLength(2))
    await wait(50)
    await server.create('牛乳')
    expect(await titlesUntil(agent, '牛乳')).toEqual(['牛乳'])
  },
  10_000,
)

it.concurrent.each(everyWay)(
  '12 途中で 503 が返っても、直れば続きが届く: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode, webhookTtlMs: 2000 })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    server.failNext()
    server.dropConnections()
    await agent.renew()
    await server.create('牛乳')
    expect(await titlesUntil(agent, '牛乳')).toEqual(['牛乳'])
  },
  10_000,
)

it.concurrent.each(everyWay)(
  '13 イベントを調べる処理が失敗しても、直れば続きが届く: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.completed')
    server.failChecks()
    server.complete('牛乳')
    expect(await titlesUntil(agent, '牛乳')).toEqual(['牛乳'])
    expect(agent.missed()).toBe(0)
  },
)

// 公式の要件: events:push:terminated, events:webhook:terminated
it.concurrent.each(waysOf('push', 'webhook'))(
  '14 権限を取り消されると、理由とともに終わる: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    await server.revoke()
    await eventually(() => expect(agent.ended()).toBe('revoked'))
    await server.create('取り消された後')
    expect(await agent.events()).toEqual([])
  },
)

// 公式の要件: events:poll:errors, typescript:events:errors
it.concurrent.each(everyWay)(
  '15 存在しない種類や間違った条件は、理由とともに断られる: $mode / $who',
  async ({ mode, connect }) => {
    const agent = await connect(startServer({ mode }))
    await expect(agent.subscribe('todo.unknown')).rejects.toThrow(/not found|todo\.unknown/)
    const invalid = 1 as unknown as string
    await expect(agent.subscribe('todo.created', { project: invalid })).rejects.toThrow(/project/)
  },
)

it.concurrent.each(everyWay)(
  '16 認証が切れると、購読が終わったとわかる: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode, webhookTtlMs: 2000 })
    const agent = await connect(server, 'alice', { expiresInMs: 500 })
    await agent.subscribe('todo.created')
    await wait(600)
    server.dropConnections()
    await eventually(async () => {
      await agent.events().catch(() => {})
      expect(agent.ended()).toBeDefined()
    })
  },
  10_000,
)

it.concurrent.each(everyWay)(
  '17 種類の定義が変わり、覚えた位置を断られても、今からの分が届く: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode, webhookTtlMs: 2000 })
    const agent = await connect(server)
    await agent.subscribe('todo.completed')
    server.complete('1')
    await titlesUntil(agent, '1')
    server.changeSchema()
    await wait(100)
    await agent.renew()
    await eventually(async () => {
      server.complete('2')
      await wait(200)
      expect((await agent.events()).map(({ title }) => title)).toContain('2')
    })
  },
  15_000,
)

it.concurrent.each(everyWay)(
  '28 使えない相手に頼むと、理由とともに断られる: $mode / $who',
  async ({ mode, connect }) => {
    const agent = await connect(startServer({ mode }))
    await expect(agent.subscribe('todo.elsewhere')).rejects.toThrow(/deliver/)
    const unaware = await connect(startServer({ mode, offersEvents: false }))
    await expect(unaware.subscribe('todo.created')).rejects.toThrow(/does not support/)
  },
)
