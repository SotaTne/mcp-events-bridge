import { expect } from 'vitest'
import { startServer } from '../app/server'
import { compare } from '../requirements/compare'
import { eventually, titlesUntil } from './waiting'

compare(
  '購読した後のイベントだけが届く',
  {
    modes: ['poll', 'push', 'webhook'],
    meets: ['events:poll:bootstrap', 'events:cursor:absent-is-null', 'events:push:delivery'],
  },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    await server.create('前')
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    await server.create('後')
    expect(await titlesUntil(agent, '後')).toEqual(['後'])
    expect(agent.gaps()).toEqual([])
  },
)

compare(
  '条件に合う、本人のイベントだけが届く',
  { modes: ['poll', 'push', 'webhook'], because: '他人のイベントが見えると、秘密が漏れる' },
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

compare(
  '同じ人が 2 つの会話で同じ購読をして、片方が解除しても、もう片方には届く',
  {
    modes: ['poll', 'push', 'webhook'],
    because: '同じ人が Codex と Muse を使うように、片方の都合でもう片方が止まると困る',
  },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const [codex, muse] = await Promise.all([
      connect(server, 'alice', 'codex'),
      connect(server, 'alice', 'muse'),
    ])
    await Promise.all([codex.subscribe('todo.created'), muse.subscribe('todo.created')])
    await server.create('牛乳')
    expect(await titlesUntil(codex, '牛乳')).toEqual(['牛乳'])
    expect(await titlesUntil(muse, '牛乳')).toEqual(['牛乳'])
    await codex.unsubscribe('todo.created')
    await server.create('パン')
    expect(await titlesUntil(muse, 'パン')).toEqual(['牛乳', 'パン'])
    expect((await codex.events()).map(({ data }) => data.title)).toEqual(['牛乳'])
  },
)

compare(
  '解除すると止まる',
  { modes: ['push', 'webhook'], meets: ['events:push:cancel', 'events:webhook:unsubscribe'] },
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

compare(
  '同じイベントが 2 回出ても、1 回だけ届く',
  { modes: ['push', 'webhook'], meets: ['events:client:dedupe'] },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    await server.create('牛乳', { eventId: '1' })
    await server.create('牛乳', { eventId: '1' })
    await server.create('パン', { eventId: '2' })
    expect((await titlesUntil(agent, 'パン')).toSorted()).toEqual(['パン', '牛乳'])
  },
)

compare(
  '1 人が 5 つ同時に購読でき、それぞれに届く',
  { modes: ['push', 'webhook'], because: '一度に頼んだうちのいくつかだけが断られると困る' },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    const projects = ['1', '2', '3', '4', '5']
    await Promise.all(projects.map((project) => agent.subscribe('todo.created', { project })))
    await Promise.all(projects.map((project) => server.create(project, { project })))
    for (const project of projects) await titlesUntil(agent, project)
  },
)

compare(
  '購読できる数はサーバーの上限どおりで、解除すると枠が空く',
  {
    modes: ['push', 'webhook'],
    because:
      'Bridge が枠を余分に使ったり、解除しても空けなかったりすると、購読できる数が減っていく',
  },
  async ({ mode, connect, expect }) => {
    const server = startServer({ mode, maxSubscriptions: 8 })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    await agent.subscribe('todo.viewed')
    const oneMore = () => agent.subscribe('todo.completed')
    await expect(oneMore()).rejects.toThrow('Subscription limit for this principal reached')
    await agent.unsubscribe('todo.viewed')
    await eventually(oneMore)
  },
)

compare(
  '日本語の長い名前の種類も使える',
  { modes: ['poll', 'push', 'webhook'], because: '仕様は名前の文字も長さも決めていない' },
  async ({ mode, connect }) => {
    const createdName = `やること.${'作成'.repeat(80)}`
    const server = startServer({ mode, createdName })
    const agent = await connect(server)
    await agent.subscribe(createdName)
    await server.create('牛乳')
    expect(await titlesUntil(agent, '牛乳')).toEqual(['牛乳'])
    expect(await agent.events()).toMatchObject([{ name: createdName }])
  },
)

compare(
  '条件をヘッダーにも写す種類を、日本語や記号でも使える',
  { modes: ['poll', 'push', 'webhook'], meets: ['events:mcp-param'] },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    const project = ' =?base64?仕事?= 😀\n'
    await agent.subscribe('todo.created', { project })
    await server.create('届く', { project })
    expect(await titlesUntil(agent, '届く')).toEqual(['届く'])
  },
)

compare(
  'サーバーが送ったイベントの中身が、足りなくも増えもせずに届く',
  {
    modes: ['poll', 'push', 'webhook'],
    because: '黙って一部が消えると、なくなったことにも気づけない',
  },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    const extra = {
      eventId: 'upstream_1',
      timestamp: '2026-01-01T09:00:00+09:00',
      _meta: { 'example.com/color': '赤' },
    }
    await server.create('牛乳', extra)
    await titlesUntil(agent, '牛乳')
    const data = { title: '牛乳', owner: 'alice', project: '仕事' }
    expect(await agent.events()).toEqual([{ name: 'todo.created', data, ...extra }])
  },
)
