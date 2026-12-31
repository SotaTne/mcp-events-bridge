import { expect } from 'vitest'
import { startServer } from '../app/server'
import { compare } from '../requirements/compare'
import { eventually, titlesUntil, wait } from './waiting'

compare(
  '最初の購読で 503 が返っても、購読できる',
  { modes: ['push'], because: 'サーバーの一時的なエラーで、購読を始められないと困る' },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    server.failNext()
    await agent.subscribe('todo.created')
    await eventually(() => expect(server.requestCount('events/stream')).toBe(2))
    await wait(50)
    await server.create('牛乳')
    expect(await titlesUntil(agent, '牛乳')).toEqual(['牛乳'])
  },
)

compare(
  '途中で 503 が返っても、直れば続きが届く',
  { modes: ['poll', 'push'], because: 'サーバーの一時的なエラーで、購読が黙って止まると困る' },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    server.failNext()
    server.dropConnections()
    await server.create('牛乳')
    expect(await titlesUntil(agent, '牛乳')).toEqual(['牛乳'])
  },
)

compare(
  'イベントを 1 回保存できなくても、全部届く',
  {
    modes: ['push', 'webhook'],
    because: '保存先が一瞬止まっただけで、イベントを黙って失うと困る',
  },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    server.failStore()
    await server.create('牛乳')
    await server.create('パン')
    await titlesUntil(agent, '牛乳')
    const titles = await titlesUntil(agent, 'パン')
    expect(titles).toHaveLength(2)
    // webhook は順番を約束しない。
    if (mode === 'push') expect(titles).toEqual(['牛乳', 'パン'])
  },
)

compare(
  '権限を取り消されると、理由とともに終わる',
  { modes: ['push', 'webhook'], meets: ['events:push:terminated', 'events:webhook:terminated'] },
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

compare(
  '存在しない種類や間違った条件は、理由とともに断られる',
  {
    modes: ['poll', 'push', 'webhook'],
    meets: ['events:poll:errors', 'typescript:events:errors'],
  },
  async ({ mode, connect, expect }) => {
    const agent = await connect(startServer({ mode }))
    await expect(agent.subscribe('todo.unknown')).rejects.toThrow(/not found|todo\.unknown/)
    const invalid = 1 as unknown as string
    await expect(agent.subscribe('todo.created', { project: invalid })).rejects.toThrow(/project/)
  },
)

compare(
  '認証が切れると、購読が終わったとわかる',
  { modes: ['poll', 'push'], because: '届かなくなったと気づけないと、認証をやり直せない' },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    agent.signInAgain(2000)
    await agent.subscribe('todo.created')
    await wait(2100)
    server.dropConnections()
    await eventually(async () => {
      await agent.events().catch(() => {})
      expect(agent.ended()).toBeDefined()
    })
  },
)

compare(
  '期限の前に認証をやり直せば、期限を過ぎてつなぎ直しても、続きが届く',
  { modes: ['push'], because: '認証の期限のたびに止まると、長く見張れない' },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    agent.signInAgain(2000)
    await agent.subscribe('todo.created')
    agent.signInAgain()
    await agent.renew()
    await wait(2100)
    server.dropConnections()
    await server.create('最初の期限の後')
    expect(await titlesUntil(agent, '最初の期限の後')).toEqual(['最初の期限の後'])
    expect(agent.ended()).toBeUndefined()
  },
)

compare(
  '種類の定義が変わり、覚えた位置を断られても、今からの分が届く',
  { modes: ['push', 'webhook'], because: 'サーバーを更新するたびに、購読が止まると困る' },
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
      expect((await agent.events()).map(({ data }) => data.title)).toContain('2')
    })
  },
)

compare(
  '使えない相手に頼むと、理由とともに断られる',
  { modes: ['poll', 'push', 'webhook'], meets: ['events:client:gating'] },
  async ({ mode, connect, expect }) => {
    const agent = await connect(startServer({ mode }))
    await expect(agent.subscribe('todo.elsewhere')).rejects.toThrow(/deliver/)
    const unaware = await connect(startServer({ mode, offersEvents: false }))
    await expect(unaware.subscribe('todo.created')).rejects.toThrow(/does not support/)
  },
)
