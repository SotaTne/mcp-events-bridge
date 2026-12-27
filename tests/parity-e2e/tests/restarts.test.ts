import { expect, it } from 'vitest'
import { startServer } from '../app/server'
import { eventually, titlesUntil, wait, waysOf } from '../app/ways'

it.concurrent.each(waysOf('push'))(
  '18 接続が切れても、つなぎ直して続きが届く: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    await server.create('切れる前')
    await titlesUntil(agent, '切れる前')
    server.dropConnections()
    await server.create('切れている間')
    expect(await titlesUntil(agent, '切れている間')).toEqual(['切れる前', '切れている間'])
    expect(agent.missed()).toBe(0)
  },
  10_000,
)

// 公式の要件: typescript:events:store:restart
it.concurrent.each(waysOf('webhook'))(
  '19 再起動の後も、購読し直さずに届く: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    server.stop()
    await wait(5)
    server.start()
    await server.create('再起動の後')
    expect(await titlesUntil(agent, '再起動の後')).toEqual(['再起動の後'])
    await eventually(() => expect(agent.missed()).toBe(1))
  },
)

it.concurrent.each(waysOf('webhook'))(
  '20 届けられないまま再起動すると、更新で抜けたと知らせる: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode, webhookTtlMs: 2000 })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    server.setNetworkDown(true)
    await server.create('届かない')
    server.stop()
    await wait(5)
    server.start()
    server.setNetworkDown(false)
    await agent.renew()
    await eventually(() => expect(agent.missed()).toBe(1))
    await server.create('再起動の後')
    expect(await titlesUntil(agent, '再起動の後')).toEqual(['再起動の後'])
    expect(agent.missed()).toBe(1)
  },
  10_000,
)

// 公式の要件: events:webhook:signature の近く（256 KiB を超える本文は送られない）
it.concurrent.each(waysOf('webhook'))(
  '20b 大きすぎるイベントは届かず、抜けたと知らせる: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    await server.create('大'.repeat(100_000))
    await server.create('普通')
    expect(await titlesUntil(agent, '普通')).toEqual(['普通'])
    await eventually(() => expect(agent.missed()).toBe(1))
  },
)

// 公式の要件: typescript:events:store:restart
it.concurrent.each(waysOf('webhook'))(
  '21 止まっていた間の分が、更新で届く: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode, webhookTtlMs: 2000 })
    const agent = await connect(server)
    await agent.subscribe('todo.completed')
    server.complete('止まる前')
    await titlesUntil(agent, '止まる前')
    server.stop()
    server.complete('止まっていた間')
    server.start()
    await agent.renew()
    expect(await titlesUntil(agent, '止まっていた間')).toEqual(['止まる前', '止まっていた間'])
    expect(agent.missed()).toBe(0)
  },
  10_000,
)

// 公式の要件: typescript:events:store:replicas
it.concurrent.each(waysOf('webhook'))(
  '22 2 台目で更新、受信、解除ができる: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode, webhookTtlMs: 2000 })
    const agent = await connect(server)
    await agent.subscribe('todo.viewed')
    server.start()
    await agent.renew()
    await server.view('2 台目から')
    expect(await titlesUntil(agent, '2 台目から')).toEqual(['2 台目から'])
    await agent.unsubscribe('todo.viewed')
    await server.view('解除の後')
    expect(await agent.events()).toHaveLength(1)
  },
  10_000,
)

// 公式の要件: events:webhook:ttl, events:webhook:refresh
it.concurrent.each(waysOf('webhook'))(
  '23a 期限の前に更新すれば、期限を過ぎても届く: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode, webhookTtlMs: 2000 })
    const agent = await connect(server)
    await agent.subscribe('todo.viewed')
    await wait(1000)
    await agent.renew()
    await wait(1200)
    await server.view('最初の期限の後')
    expect(await titlesUntil(agent, '最初の期限の後')).toEqual(['最初の期限の後'])
  },
  10_000,
)

it.concurrent.each(waysOf('webhook'))(
  '23b 何もしなくても、期限を過ぎて届く: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode, webhookTtlMs: 1000 })
    const agent = await connect(server)
    await agent.subscribe('todo.viewed')
    await wait(1500)
    await server.view('期限の後')
    expect(await titlesUntil(agent, '期限の後')).toEqual(['期限の後'])
  },
  10_000,
)

it.concurrent.each(waysOf('push'))(
  '24 サーバーが再起動しても、つなぎ直して届く: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    server.stop()
    server.start()
    await eventually(async () => {
      await server.create('再起動の後')
      await wait(200)
      expect(await agent.events()).not.toEqual([])
    })
  },
  10_000,
)

it.concurrent.each(waysOf('webhook'))(
  '17b 止まっている間に種類の定義が変わっても、今からの分が届く: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode, webhookTtlMs: 2000 })
    const agent = await connect(server)
    await agent.subscribe('todo.completed')
    server.complete('1')
    await titlesUntil(agent, '1')
    server.stop()
    server.changeSchema()
    server.start()
    await agent.renew()
    await eventually(async () => {
      server.complete('2')
      await wait(200)
      expect((await agent.events()).map(({ title }) => title)).toContain('2')
    })
  },
  15_000,
)
