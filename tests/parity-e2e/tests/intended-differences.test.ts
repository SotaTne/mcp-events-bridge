import { expect, it } from 'vitest'
import { startServer } from '../app/server'
import { everyWay, eventually, titlesUntil, wait, waysOf } from '../app/ways'

// 標準とわざと違うところ。ここにないのに違えば、直すべき誤りとして扱う。

// 公式の要件: events:list:descriptors, events:list:delivery
it.concurrent.each(everyWay)(
  '一覧の届き方: polyfill は、自分が使える方式だけを見せる: $mode / $who',
  async ({ mode, who, connect }) => {
    const listed = await (await connect(startServer({ mode }))).list()
    expect(listed.find(({ name }) => name === 'todo.created')).toMatchObject({
      delivery: { standard: ['poll', 'push', 'webhook'], polyfill: [mode] }[who],
      inputSchema: { type: 'object', required: ['project'] },
      payloadSchema: { type: 'object', required: ['title', 'owner', 'project'] },
    })
  },
)

// 公式の要件: events:client:dedupe
it.concurrent.each(waysOf('poll', 'webhook'))(
  '同じイベントが 2 回出たとき: polyfill は、届いたものを覚えていないので 2 回届ける: $mode / $who',
  async ({ mode, who, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    await server.create('牛乳', { eventId: '1' })
    await server.create('牛乳', { eventId: '1' })
    await server.create('パン', { eventId: '2' })
    expect((await titlesUntil(agent, 'パン')).toSorted()).toEqual(
      { standard: ['パン', '牛乳'], polyfill: ['パン', '牛乳', '牛乳'] }[who],
    )
  },
)

it.concurrent.each(waysOf('webhook'))(
  '購読や更新で 503 が返ったとき: polyfill は失敗を返し、もう一度頼めば届く: $mode / $who',
  async ({ mode, who, connect }) => {
    const server = startServer({ mode, webhookTtlMs: 2000 })
    const agent = await connect(server)
    const attempts = () => server.requests.filter((method) => method === 'events/subscribe')
    /** 標準は自分で頼み直すので、それを待つ。 */
    async function askTwice(ask: () => Promise<void>, attemptsSoFar: number) {
      server.failNext()
      if (who === 'polyfill') {
        await expect(ask()).rejects.toThrow('Service Unavailable')
        await ask()
      } else {
        await ask()
        await eventually(() => expect(attempts()).toHaveLength(attemptsSoFar))
        await wait(50)
      }
    }

    await askTwice(() => agent.subscribe('todo.created'), 2)
    await askTwice(() => agent.renew(), 4)
    await server.create('牛乳')
    expect(await titlesUntil(agent, '牛乳')).toEqual(['牛乳'])
  },
  10_000,
)

// 公式の要件: events:webhook:ttl, events:webhook:refresh
it.concurrent.each(waysOf('webhook'))(
  '更新を頼まないまま期限を過ぎたとき: polyfill は、自分では更新しないので止まる: $mode / $who',
  async ({ mode, who, connect }) => {
    const server = startServer({ mode, webhookTtlMs: 1000 })
    const agent = await connect(server)
    await agent.subscribe('todo.viewed')
    await wait(1500)
    await server.view('期限の後')
    if (who === 'polyfill') {
      expect(await agent.events()).toEqual([])
      await agent.subscribe('todo.viewed')
    }
    await server.view('その後')
    expect(await titlesUntil(agent, 'その後')).toEqual(
      { standard: ['期限の後', 'その後'], polyfill: ['その後'] }[who],
    )
  },
  10_000,
)

it.concurrent.each(waysOf('webhook'))(
  '認証が切れたとき: polyfill では、更新を断られてわかる: $mode / $who',
  async ({ mode, who, connect }) => {
    const server = startServer({ mode, webhookTtlMs: 2000 })
    const agent = await connect(server, 'alice', { expiresInMs: 2000 })
    await agent.subscribe('todo.created')
    await wait(2100)
    if (who === 'polyfill') await expect(agent.renew()).rejects.toThrow('Unauthorized')
    else await eventually(() => expect(agent.ended()).toBeDefined())
  },
  10_000,
)

it.concurrent.each(waysOf('poll'))(
  '種類の定義が変わり、覚えた位置を断られたとき: polyfill は断り、位置なしで頼めば今から届く: $mode / $who',
  async ({ mode, who, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.completed')
    server.changeSchema()
    if (who === 'polyfill') {
      await expect(agent.events()).rejects.toThrow('The schema changed')
      await agent.subscribe('todo.completed')
    } else await eventually(() => expect(agent.missed()).toBe(1))
    server.complete('牛乳')
    expect(await titlesUntil(agent, '牛乳')).toEqual(['牛乳'])
  },
)

it.concurrent.each(waysOf('webhook'))(
  '止まっている間に種類の定義が変わったとき: polyfill の購読は理由とともに終わり、購読し直せば届く: $mode / $who',
  async ({ mode, who, connect }) => {
    const server = startServer({ mode, webhookTtlMs: 2000 })
    const agent = await connect(server)
    await agent.subscribe('todo.completed')
    server.complete('変わる前')
    await titlesUntil(agent, '変わる前')
    server.stop()
    server.changeSchema()
    server.start()
    await agent.renew()
    if (who === 'polyfill') {
      await eventually(() => expect(agent.ended()).toBe('The schema changed'))
      await agent.subscribe('todo.completed')
    } else await eventually(() => expect(agent.missed()).toBe(1))
    server.complete('変わった後')
    expect(await titlesUntil(agent, '変わった後')).toEqual(['変わる前', '変わった後'])
  },
  15_000,
)

it.concurrent.each(waysOf('push'))(
  'サーバーが再起動したとき: polyfill の購読は一緒に消え、購読し直せば届く: $mode / $who',
  async ({ mode, who, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    const connections = () => server.requests.filter((method) => method === 'events/stream')
    server.stop()
    server.start()
    if (who === 'polyfill') {
      await server.create('再起動の後')
      expect(await agent.events()).toEqual([])
      await agent.subscribe('todo.created')
    } else await eventually(() => expect(connections()).toHaveLength(2))
    await wait(50)
    await server.create('その後')
    expect(await titlesUntil(agent, 'その後')).toEqual(['その後'])
  },
  10_000,
)
