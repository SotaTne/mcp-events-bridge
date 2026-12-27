import { expect, it } from 'vitest'
import { startServer } from '../app/server'
import { eventually, everyWay, titlesUntil } from '../app/ways'

// 公式の要件: events:poll:replay
it.concurrent.each(everyWay)(
  '06 渡した位置の続きから届く: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    for (const title of ['1', '2', '3']) server.complete(title)
    const agent = await connect(server)
    await agent.subscribe('todo.completed', { cursor: '1:1' })
    await titlesUntil(agent, '2')
    // webhook の順番は決まっていない。
    expect((await titlesUntil(agent, '3')).toSorted()).toEqual(['2', '3'])
    expect(agent.missed()).toBe(0)
  },
)

// 公式の要件: events:poll:has-more
it.concurrent.each(everyWay)(
  '07 たまった分が多くても、全部届く: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    const titles = Array.from({ length: 250 }, (_, index) => String(index))
    for (const title of titles) server.complete(title)
    const agent = await connect(server)
    await agent.subscribe('todo.completed', { cursor: '1:0' })
    await eventually(async () => expect(await agent.events()).toHaveLength(250))
    expect(new Set((await agent.events()).map(({ title }) => title))).toEqual(new Set(titles))
  },
)

// 公式の要件: events:cursor:max-age
it.concurrent.each(everyWay)(
  '08 古すぎる分は飛ばし、抜けたと知らせる: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    server.complete('1 時間前', { at: new Date(Date.now() - 3_600_000) })
    server.complete('今')
    const agent = await connect(server)
    await agent.subscribe('todo.completed', { cursor: '1:0', maxAgeMs: 60_000 })
    expect(await titlesUntil(agent, '今')).toEqual(['今'])
    expect(agent.missed()).toBe(1)
  },
)

// 公式の要件: events:poll:truncated
it.concurrent.each(everyWay)(
  '09 渡した位置からの分がもうなければ、抜けたと知らせる: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    for (const title of ['1', '2', '3']) server.complete(title)
    server.forgetCompleted(2)
    const agent = await connect(server)
    await agent.subscribe('todo.completed', { cursor: '1:0' })
    expect(await titlesUntil(agent, '3')).toEqual(['3'])
    expect(agent.missed()).toBe(1)
  },
)

// 公式の要件: typescript:events:emit-only:no-replay
it.concurrent.each(everyWay)(
  '10 再送できない種類は、位置を渡しても今から届く: $mode / $who',
  async ({ mode, connect }) => {
    const server = startServer({ mode })
    await server.view('前')
    const agent = await connect(server)
    await agent.subscribe('todo.viewed', { cursor: 'どこか' })
    await server.view('後')
    expect(await titlesUntil(agent, '後')).toEqual(['後'])
    expect(agent.missed()).toBe(0)
  },
)
