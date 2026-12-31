import { expect } from 'vitest'
import { startServer } from '../app/server'
import { compare } from '../requirements/compare'
import { eventually, titlesUntil, wait } from './waiting'

// 標準とわざと違うところ。ここにないのに違えば、直すべき誤りとして扱う。

compare(
  '一覧の届き方: polyfill は、自分が使える方式だけを見せる',
  {
    modes: ['poll', 'push', 'webhook'],
    meets: ['events:list:descriptors', 'events:list:delivery'],
  },
  async ({ mode, who, connect }) => {
    const listed = await (await connect(startServer({ mode }))).list()
    expect(listed.find(({ name }) => name === 'todo.created')).toMatchObject({
      description: 'A todo was created.',
      delivery: { standard: ['poll', 'push', 'webhook'], polyfill: [mode] }[who],
      inputSchema: { type: 'object', required: ['project'] },
      payloadSchema: { type: 'object', required: ['title', 'owner', 'project'] },
      _meta: { 'example.com/icon': 'plus' },
    })
  },
)

compare(
  '同じイベントが 2 回出たとき: poll の polyfill は、答えたものを覚えていないので 2 回答える',
  { modes: ['poll'], meets: ['events:client:dedupe'] },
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

compare(
  '中身の違うイベントに同じ eventId が付いていたとき: polyfill は、捨てずにどちらも届ける',
  {
    modes: ['poll', 'webhook'],
    because: '1 回多く届いても読めばわかる。捨てると、なくなったことに気づけない',
  },
  async ({ mode, who, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    await server.create('牛乳', { eventId: '1' })
    await server.create('卵', { eventId: '1' })
    await server.create('パン', { eventId: '2' })
    expect((await titlesUntil(agent, 'パン')).toSorted()).toEqual(
      { standard: ['パン', '牛乳'], polyfill: ['パン', '牛乳', '卵'].toSorted() }[who],
    )
  },
)

compare(
  '購読や更新で 503 が返ったとき: polyfill は失敗を返し、もう一度頼めば届く',
  { modes: ['webhook'], because: '頼み直せば続けられるとわからないと、エージェントが諦めてしまう' },
  async ({ mode, who, connect, expect }) => {
    const server = startServer({ mode, webhookTtlMs: 2000 })
    const agent = await connect(server)
    /** 標準は自分で頼み直すので、それを待つ。 */
    async function askTwice(ask: () => Promise<void>, attemptsSoFar: number) {
      server.failNext()
      if (who === 'polyfill') {
        await expect(ask()).rejects.toThrow('Service Unavailable')
        await ask()
      } else {
        await ask()
        await eventually(() => expect(server.requestCount('events/subscribe')).toBe(attemptsSoFar))
        await wait(50)
      }
    }

    await askTwice(() => agent.subscribe('todo.created'), 2)
    await askTwice(() => agent.renew(), 4)
    await server.create('牛乳')
    expect(await titlesUntil(agent, '牛乳')).toEqual(['牛乳'])
  },
)

compare(
  '更新を頼まないまま期限を過ぎたとき: polyfill は、自分では更新しないので止まる',
  { modes: ['webhook'], meets: ['events:webhook:ttl', 'events:webhook:refresh'] },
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
)

compare(
  '認証が切れたとき: polyfill では、更新を断られてわかる',
  { modes: ['webhook'], because: '届かなくなったと気づけないと、認証をやり直せない' },
  async ({ mode, who, connect, expect }) => {
    const server = startServer({ mode, webhookTtlMs: 2000 })
    const agent = await connect(server)
    agent.signInAgain(2000)
    await agent.subscribe('todo.created')
    await wait(2100)
    if (who === 'polyfill') await expect(agent.renew()).rejects.toThrow('Unauthorized')
    else await eventually(() => expect(agent.ended()).toBeDefined())
  },
)

compare(
  '種類の定義が変わり、覚えた位置を断られたとき: polyfill は断り、位置なしで頼めば今から届く',
  { modes: ['poll'], because: '断られた後に続ける方法がないと、購読が止まったままになる' },
  async ({ mode, who, connect, expect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.completed')
    server.changeSchema()
    if (who === 'polyfill') {
      await expect(agent.events()).rejects.toThrow('The schema changed')
      await agent.subscribe('todo.completed')
    } else
      await eventually(() =>
        expect(agent.gaps()).toEqual([{ name: 'todo.completed', arguments: { project: '仕事' } }]),
      )
    server.complete('牛乳')
    expect(await titlesUntil(agent, '牛乳')).toEqual(['牛乳'])
  },
)

compare(
  '止まっている間に種類の定義が変わったとき: polyfill の購読は理由とともに終わり、購読し直せば届く',
  {
    modes: ['webhook'],
    because: 'cursorStore に残った古い位置のせいで、購読が止まったままになると困る',
  },
  async ({ mode, who, connect }) => {
    const server = startServer({ mode, webhookTtlMs: 2000 })
    const agent = await connect(server)
    await agent.subscribe('todo.completed')
    server.complete('変わる前')
    await titlesUntil(agent, '変わる前')
    server.stop()
    server.changeSchema()
    await server.start()
    await agent.renew()
    if (who === 'polyfill') {
      await eventually(() => expect(agent.ended()).toBe('The schema changed'))
      await agent.subscribe('todo.completed')
    } else
      await eventually(() =>
        expect(agent.gaps()).toEqual([{ name: 'todo.completed', arguments: { project: '仕事' } }]),
      )
    server.complete('変わった後')
    expect(await titlesUntil(agent, '変わった後')).toEqual(['変わる前', '変わった後'])
  },
)

compare(
  'サーバーが再起動したとき: polyfill の購読は一緒に消え、購読し直せば続きから届く',
  { modes: ['push'], because: 'push の購読はメモリにだけある。消えた後に始め直せないと困る' },
  async ({ mode, who, connect }) => {
    const server = startServer({ mode })
    const agent = await connect(server)
    await agent.subscribe('todo.created')
    server.stop()
    await server.start()
    await server.create('再起動の後')
    if (who === 'polyfill') {
      expect(await agent.events()).toEqual([])
      await agent.subscribe('todo.created')
    }
    await titlesUntil(agent, '再起動の後')
    await server.create('その後')
    expect(await titlesUntil(agent, 'その後')).toEqual(['再起動の後', 'その後'])
    expect(agent.gaps()).toEqual([{ name: 'todo.created', arguments: { project: '仕事' } }])
  },
)
