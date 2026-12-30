import { expect } from 'vitest'
import { startServer } from '../app/server'
import { compare } from '../requirements/compare'
import { eventually, titlesUntil, wait } from './waiting'

compare(
  '接続が切れても、つなぎ直して続きが届く',
  { modes: ['push'], because: '切れている間のイベントを黙って失うと困る' },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    await server.create('切れる前')
    await titlesUntil(agent, '切れる前')
    server.dropConnections()
    await server.create('切れている間')
    expect(await titlesUntil(agent, '切れている間')).toEqual(['切れる前', '切れている間'])
    expect(agent.gaps()).toEqual([])
    expect(agent.ended()).toBeUndefined()
  },
)

// 生存確認の合図が 3 回分途絶えると、SDK は切れたと考えてつなぎ直す。
compare(
  'イベントがしばらく来なくても、つなぎ直さずに待ち、次のイベントが届く',
  { modes: ['push'], meets: ['events:push:heartbeat-grant'] },
  async ({ mode, connect }) => {
    const server = startServer({ mode, heartbeatMs: 500 })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    await wait(3000)
    await server.create('牛乳')
    expect(await titlesUntil(agent, '牛乳')).toEqual(['牛乳'])
    expect(server.requestCount('events/stream')).toBe(1)
  },
)

compare(
  '再起動の後も、購読し直さずに届く',
  { modes: ['webhook'], meets: ['typescript:events:store:restart'] },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    server.stop()
    await server.start()
    await server.create('再起動の後')
    expect(await titlesUntil(agent, '再起動の後')).toEqual(['再起動の後'])
    await eventually(() =>
      expect(agent.gaps()).toEqual([{ name: 'todo.created', arguments: { project: '仕事' } }]),
    )
  },
)

compare(
  '届けられないまま再起動すると、更新で抜けたと知らせる',
  { modes: ['webhook'], because: '黙って失うと、確かめ直すこともできない' },
  async ({ mode, connect }) => {
    const server = startServer({ mode, webhookTtlMs: 2000 })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    server.setNetworkDown(true)
    await server.create('届かない')
    server.stop()
    await server.start()
    server.setNetworkDown(false)
    await agent.renew()
    await eventually(() =>
      expect(agent.gaps()).toEqual([{ name: 'todo.created', arguments: { project: '仕事' } }]),
    )
    await server.create('再起動の後')
    expect(await titlesUntil(agent, '再起動の後')).toEqual(['再起動の後'])
    expect(agent.gaps()).toEqual([{ name: 'todo.created', arguments: { project: '仕事' } }])
  },
)

compare(
  '大きすぎるイベントは届かず、抜けたと知らせる',
  {
    modes: ['webhook'],
    because: 'SDK は 256 KiB を超える本文を送らない。黙って失うと、確かめ直せない',
  },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    await server.create('大'.repeat(100_000))
    await server.create('普通')
    expect(await titlesUntil(agent, '普通')).toEqual(['普通'])
    await eventually(() =>
      expect(agent.gaps()).toEqual([{ name: 'todo.created', arguments: { project: '仕事' } }]),
    )
  },
)

compare(
  '止まっていた間の分が、更新で届く',
  { modes: ['push', 'webhook'], meets: ['typescript:events:store:restart'] },
  async ({ mode, connect }) => {
    const server = startServer({ mode, webhookTtlMs: 2000 })
    const agent = await connect(server)
    await agent.subscribe('todo.completed')
    server.complete('止まる前')
    await titlesUntil(agent, '止まる前')
    server.stop()
    server.complete('止まっていた間')
    await server.start()
    await agent.renew()
    expect(await titlesUntil(agent, '止まっていた間')).toEqual(['止まる前', '止まっていた間'])
    expect(agent.gaps()).toEqual([])
  },
)

compare(
  '2 台目で更新、受信、解除ができる',
  { modes: ['webhook'], meets: ['typescript:events:store:replicas', 'events:webhook:identity'] },
  async ({ mode, connect }) => {
    const server = startServer({ mode, webhookTtlMs: 2000 })
    const agent = await connect(server)
    await agent.subscribe('todo.viewed')
    await server.start()
    await agent.renew()
    await server.view('2 台目から')
    expect(await titlesUntil(agent, '2 台目から')).toEqual(['2 台目から'])
    await agent.unsubscribe('todo.viewed')
    await server.view('解除の後')
    expect(await agent.events()).toHaveLength(1)
  },
)

compare(
  '期限の前に更新すれば、期限を過ぎても届く',
  { modes: ['webhook'], meets: ['events:webhook:ttl', 'events:webhook:refresh'] },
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
)
