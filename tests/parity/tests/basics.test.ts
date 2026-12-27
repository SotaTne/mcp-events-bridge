import { expect, it } from 'vitest'
import { startServer } from '../app/server'
import { everyWay, titlesUntil, waysOf } from '../app/ways'

// 公式の要件: events:list:descriptors, events:list:delivery
it.concurrent.each(everyWay)(
  '01 使えるイベントの種類がわかる: $mode / $who',
  async ({ mode, connect }) => {
    const agent = await connect(startServer({ mode }))
    const listed = await agent.list()
    expect(listed.find(({ name }) => name === 'todo.created')).toMatchObject({
      delivery: ['poll', 'push', 'webhook'],
      inputSchema: { type: 'object', required: ['project'] },
      payloadSchema: { type: 'object', required: ['title', 'owner', 'project'] },
    })
  },
)

// 公式の要件: events:poll:bootstrap, events:push:delivery
it.concurrent.each(everyWay)(
  '02 購読した後のイベントだけが届く: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    await server.create('前')
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    await server.create('後')
    expect(await titlesUntil(agent, '後')).toEqual(['後'])
    expect(agent.missed()).toBe(0)
  },
)

it.concurrent.each(everyWay)(
  '03 条件に合う、本人のイベントだけが届く: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const [alice, bob] = await Promise.all([connect(server, 'alice'), connect(server, 'bob')])
    await Promise.all([alice.subscribe('todo.created'), bob.subscribe('todo.created')])
    await server.create('alice の家事', { project: '家事' })
    await server.create('alice の仕事')
    await server.create('bob の仕事', { owner: 'bob' })
    expect(await titlesUntil(bob, 'bob の仕事')).toEqual(['bob の仕事'])
    expect(await titlesUntil(alice, 'alice の仕事')).toEqual(['alice の仕事'])
  },
)

// 公式の要件: events:push:cancel, events:webhook:unsubscribe
it.concurrent.each(waysOf('push', 'webhook'))(
  '04 解除すると止まる: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    await agent.subscribe('todo.viewed')
    await agent.unsubscribe('todo.created')
    await server.create('解除した後')
    await server.view('続いている購読')
    expect(await titlesUntil(agent, '続いている購読')).toEqual(['続いている購読'])
  },
)

// 公式の要件: events:client:dedupe
it.concurrent.each(everyWay)(
  '05 同じイベントが 2 回出ても、1 回だけ届く: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    await server.create('牛乳', { eventId: '1' })
    await server.create('牛乳', { eventId: '1' })
    await server.create('パン', { eventId: '2' })
    expect(await titlesUntil(agent, 'パン')).toEqual(['牛乳', 'パン'])
  },
)

it.concurrent.each(everyWay)(
  '25 サーバーが付けた _meta も届く: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    await server.create('牛乳', { _meta: { 'example.com/color': 'red' } })
    await titlesUntil(agent, '牛乳')
    expect(await agent.events()).toMatchObject([{ _meta: { 'example.com/color': 'red' } }])
  },
)

it.concurrent.each(waysOf('push', 'webhook'))(
  '26 1 人が 5 つ同時に購読できる: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    const projects = ['1', '2', '3', '4', '5']
    await Promise.all(projects.map((project) => agent.subscribe('todo.created', { project })))
    await Promise.all(projects.map((project) => server.create(project, { project })))
    for (const project of projects) await titlesUntil(agent, project)
  },
  15_000,
)

// 公式の要件: events:mcp-param
it.concurrent.each(everyWay)(
  '27 条件をヘッダーにも写す種類を、日本語や記号でも使える: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    const project = ' =?base64?仕事?= 😀\n'
    await agent.subscribe('todo.created', { project })
    await server.create('届く', { project })
    expect(await titlesUntil(agent, '届く')).toEqual(['届く'])
  },
)
