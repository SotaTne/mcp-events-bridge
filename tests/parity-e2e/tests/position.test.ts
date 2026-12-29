import { expect } from 'vitest'
import { startServer } from '../app/server'
import { compare } from '../requirements/compare'
import { eventually, titlesUntil } from './waiting'

compare(
  '渡した位置の続きから届く',
  { modes: ['poll', 'push', 'webhook'], meets: ['events:poll:replay'] },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    for (const title of ['1', '2', '3']) server.complete(title)
    const agent = await connect(server)
    await agent.subscribe('todo.completed', { cursor: server.positionAfter(1) })
    await titlesUntil(agent, '2')
    // webhook の順番は決まっていない。
    expect((await titlesUntil(agent, '3')).toSorted()).toEqual(['2', '3'])
    expect(agent.gaps()).toEqual([])
  },
)

compare(
  'たまった分が多くても、全部届く',
  { modes: ['poll', 'push', 'webhook'], meets: ['events:poll:has-more'] },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const titles = Array.from({ length: 250 }, (_, index) => String(index))
    for (const title of titles) server.complete(title)
    const agent = await connect(server)
    await agent.subscribe('todo.completed', { cursor: server.positionAfter(0) })
    await eventually(async () => expect(await agent.events()).toHaveLength(250))
    expect(new Set((await agent.events()).map(({ data }) => data.title))).toEqual(new Set(titles))
  },
)

compare(
  '古すぎる分は飛ばし、抜けたと知らせる',
  { modes: ['poll', 'push', 'webhook'], meets: ['events:cursor:max-age'] },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    server.complete('1 時間前', { at: new Date(Date.now() - 3_600_000) })
    server.complete('今')
    const agent = await connect(server)
    await agent.subscribe('todo.completed', { cursor: server.positionAfter(0), maxAgeMs: 60_000 })
    expect(await titlesUntil(agent, '今')).toEqual(['今'])
    expect(agent.gaps()).toEqual([{ name: 'todo.completed', arguments: { project: '仕事' } }])
  },
)

compare(
  '渡した位置からの分がもうなければ、抜けたと知らせる',
  { modes: ['poll', 'push', 'webhook'], meets: ['events:poll:truncated'] },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    for (const title of ['1', '2', '3']) server.complete(title)
    server.forgetCompleted(2)
    const agent = await connect(server)
    await agent.subscribe('todo.completed', { cursor: server.positionAfter(0) })
    expect(await titlesUntil(agent, '3')).toEqual(['3'])
    expect(agent.gaps()).toEqual([{ name: 'todo.completed', arguments: { project: '仕事' } }])
  },
)

compare(
  '抜けたと知らせるのは、抜けた購読についてだけ',
  { modes: ['poll', 'push', 'webhook'], because: 'どれが抜けたかわからないと、確かめ直せない' },
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    for (const title of ['1', '2', '3']) server.complete(title, { project: '家事' })
    server.forgetCompleted(2)
    const [alice, bob] = await Promise.all([connect(server, 'alice'), connect(server, 'bob')])
    await Promise.all([alice.subscribe('todo.created'), bob.subscribe('todo.completed')])
    const cursor = server.positionAfter(0)
    await alice.subscribe('todo.completed', { project: '家事', cursor })
    await titlesUntil(alice, '3')
    expect(alice.gaps()).toEqual([{ name: 'todo.completed', arguments: { project: '家事' } }])
    expect(bob.gaps()).toEqual([])
  },
)
