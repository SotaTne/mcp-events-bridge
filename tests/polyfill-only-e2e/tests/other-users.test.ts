import { generateWebhookSecret } from '@modelcontextprotocol/client/ext/events'
import { createEventsToolDefinitions } from '@mcp-events-polyfill/tools'
import { describe, expect, it, vi } from 'vitest'
import { authOf, startServer } from '../app/server'

// 他人（mallory）が alice を攻撃する。どれかが失敗したら、乗っ取りか妨害の穴があいている。

const target = { name: 'todo.created', arguments: { project: '仕事' } }
const [alice, mallory] = [authOf('alice'), authOf('mallory')]

describe.each(['webhook', 'push'] as const)('%s', (mode) => {
  /** alice が購読し、イベントを 1 つ受け取った所から始める。 */
  async function startWithAlice() {
    const server = startServer({ mode })
    await server.bridge.subscribe(target, alice, { thread: 'a' })
    await server.create('牛乳')
    await vi.waitFor(() => expect(server.notified).toHaveLength(1))
    return { ...server, id: server.notified[0]!.id }
  }

  it('他人のイベントは、id を知っていて、どう書き換えても読めない', async () => {
    const { bridge, id } = await startWithAlice()
    for (const guess of [id, `alice/${id}`, `../alice/${id}`, `..%2Falice%2F${id}`]) {
      expect(await bridge.read(guess, mallory)).toBeNull()
    }
    expect(await bridge.read(id, alice)).toMatchObject({ data: { title: '牛乳' } })
  })

  it('他人の届け先を知っていても、購読は見えず、解除もできない', async () => {
    const { bridge } = await startWithAlice()
    expect(await bridge.status(mallory, { thread: 'a' })).toMatchObject({ subscriptions: [] })
    const { subscriptions } = await bridge.status(alice)
    await expect(bridge.unsubscribe(subscriptions[0]!, mallory)).rejects.toThrow('Not subscribed')
    expect(await bridge.status(alice)).toMatchObject({ subscriptions: [{ destination: 'a' }] })
  })

  it('他人と同じ条件と届け先で購読や解除をしても、他人の購読は奪えず、終わりもしない', async () => {
    const { bridge, create, notified } = await startWithAlice()
    await bridge.subscribe(target, mallory, { thread: 'a' })
    await create('パン')
    await vi.waitFor(() => expect(notified).toHaveLength(3))
    await bridge.unsubscribe(target, mallory, { thread: 'a' })
    await create('卵')
    await vi.waitFor(() => expect(notified).toHaveLength(4))
    expect(notified.map(({ principal }) => principal).sort()).toEqual([
      ...Array<string>(3).fill('alice'),
      'mallory',
    ])
  })

  it('ツールの引数や _meta で他人を名乗っても、自分の購読になるだけ', async () => {
    const { bridge, create, notified } = startServer({ mode })
    const tools = Object.fromEntries(
      createEventsToolDefinitions(bridge).map(({ name, execute }) => [name, execute]),
    )
    const claims = { principal: 'alice', authInfo: alice, destination: 'a' }
    for (const [claim, value] of Object.entries(claims)) {
      const args = { ...target, [claim]: value }
      await expect(tools.events_subscribe!(args, mallory)).rejects.toThrow('Invalid arguments')
      await expect(tools.events_unsubscribe!(args, mallory)).rejects.toThrow('Invalid arguments')
    }
    await tools.events_subscribe!(target, mallory, claims)
    await create('牛乳')
    await vi.waitFor(() => expect(notified).toHaveLength(1))
    expect(notified).toMatchObject([{ principal: 'mallory' }])
    expect(await bridge.status(alice)).toMatchObject({ subscriptions: [] })
  })

  // 利用者の名前は、保存先のキーや URL に入る。区切りの文字で、他人の場所に入れてはいけない。
  it.each(['ALICE', ' alice', '../alice', 'alice%2F', 'mallory&principal=alice'])(
    '紛らわしい名前の人は、他人の購読にもイベントにも届かず、自分の分だけ受け取る: %o',
    async (name) => {
      const { bridge, create, notified, id } = await startWithAlice()
      const lookalike = authOf(name)
      expect(await bridge.read(id, lookalike)).toBeNull()
      await expect(bridge.unsubscribe(target, lookalike, { thread: 'a' })).rejects.toThrow(
        'Not subscribed',
      )
      await bridge.subscribe(target, lookalike, { thread: 'a' })
      expect((await bridge.status(lookalike)).subscriptions).toHaveLength(1)
      await create('パン')
      await vi.waitFor(() => expect(notified).toHaveLength(3))
      expect(notified.map(({ principal }) => principal).sort()).toEqual(
        ['alice', 'alice', name].sort(),
      )
    },
  )

  it('大勢が同時に購読しても、ほかの人と入れ替わらない', async () => {
    const { bridge, create, notified } = startServer({ mode })
    const users = Array.from({ length: 20 }, (_, n) => `user-${n}`)
    await Promise.all(users.map((user) => bridge.subscribe(target, authOf(user), { thread: user })))
    await create('牛乳')
    await vi.waitFor(() => expect(notified).toHaveLength(users.length))
    for (const { principal, destination, id } of notified) {
      expect(destination).toBe(principal)
      expect(await bridge.read(id, authOf(principal))).not.toBeNull()
    }
    expect(notified.map(({ principal }) => principal).sort()).toEqual([...users].sort())
  })

  it('他人のエージェントが返事をしなくても、購読でき、知らせも届く', async () => {
    const { bridge, create, notified } = startServer({ mode, silent: 'mallory' })
    await bridge.subscribe(target, mallory)
    void create('牛乳')
    await bridge.subscribe(target, alice)
    void create('パン')
    await vi.waitFor(() => expect(notified).toMatchObject([{ principal: 'alice' }]))
  })

  it('1 人が購読できるだけ購読しても、他人の購読する枠は残る', async () => {
    const { bridge } = startServer({ mode, maxSubscriptions: 8 })
    const projects = Array.from({ length: 8 }, (_, n) => ({
      ...target,
      arguments: { project: `${n}` },
    }))
    const results = await Promise.allSettled(projects.map((it) => bridge.subscribe(it, mallory)))
    expect(results.some(({ status }) => status === 'rejected')).toBe(true)
    await bridge.subscribe(target, alice)
  })

  it('1 人にイベントが大量に届いても、他人がまだ読んでいないイベントは残る', async () => {
    const { bridge, create, notified, id } = await startWithAlice()
    await bridge.unsubscribe(target, alice, { thread: 'a' })
    await bridge.subscribe(target, mallory)
    for (let n = 0; n < 1000; n++) await create(`${n}`)
    await vi.waitFor(() => expect(notified).toHaveLength(1001), { timeout: 10_000 })
    expect(await bridge.read(id, alice)).toMatchObject({ data: { title: '牛乳' } })
  })

  it('エージェントに見えるものに、秘密の値も宛先も出ない', async () => {
    const { bridge, create, notified } = startServer({ mode })
    const tools = createEventsToolDefinitions(bridge)
    const tooLong = { ...target, arguments: { project: 'あ'.repeat(1000) } }
    const seen: unknown[] = [notified]
    const call = async (name: string, args: object) => {
      const { execute } = tools.find((tool) => tool.name === name)!
      seen.push(await execute({ ...args }, alice).catch(String))
    }
    await call('events_list', {})
    await call('events_subscribe', target)
    for (const refused of [{ name: 'none' }, { ...target, arguments: {} }, tooLong]) {
      await call('events_subscribe', refused)
    }
    await create('牛乳')
    await vi.waitFor(() => expect(notified).not.toHaveLength(0))
    await call('events_read_by_id', { id: notified[0]!.id })
    await call('events_status', {})
    await call('events_unsubscribe', target)
    await call('events_unsubscribe', target)
    expect(JSON.stringify(seen)).not.toMatch(/whsec_|master-secret|\.invalid/)
  })
})

it('push: 他人の接続と同じ番号で取り消しや同じ依頼を送っても、他人には届き続ける', async () => {
  const { bridge, create, notified, asked, sendRequestAs } = startServer({ mode: 'push' })
  await bridge.subscribe(target, alice)
  const bodies = await Promise.all(asked.map((request) => request.clone().text()))
  const opening = bodies.findIndex((body) => body.includes('"events/stream"'))
  const { headers } = asked[opening]!
  const sendAsMallory = async (body: string) => {
    const request = new Request('https://todo.example/mcp', { method: 'POST', headers, body })
    return sendRequestAs('mallory', request)
  }
  const { id, params } = JSON.parse(bodies[opening]!)
  const cancel = { method: 'notifications/cancelled', params: { ...params, requestId: id } }
  await sendAsMallory(JSON.stringify({ jsonrpc: '2.0', ...cancel }))
  const sameAgain = await sendAsMallory(bodies[opening]!)
  await sameAgain.body?.cancel()
  await create('牛乳')
  await vi.waitFor(() => expect(notified).toMatchObject([{ principal: 'alice' }]))
})

// 宛先の URL は、利用者と種類と条件がわかれば組み立てられる。知られても困らないこと。
it('他人の宛先の URL を知って、サーバーに直接頼んでも、購読も解除もできない', async () => {
  const { bridge, create, notified, sent, askDirectlyAs } = startServer()
  await bridge.subscribe(target, alice)
  const { url } = sent[0]!
  const secret = generateWebhookSecret()
  const server = askDirectlyAs('mallory')
  await expect(server.subscribeWebhook(target, { url, secret })).rejects.toThrow('challenge_failed')
  await expect(server.unsubscribeWebhook(target, url)).rejects.toThrow('not found')
  await create('牛乳')
  expect(notified).toMatchObject([{ principal: 'alice' }])
})

it('他人の宛先の URL を少し変えても、購読できず、他人にも届かない', async () => {
  const { bridge, create, notified, sent, askDirectlyAs } = startServer()
  await bridge.subscribe(target, alice)
  const { url } = sent[0]!
  const { host } = new URL(url)
  const variants = [
    `${url}&principal=mallory`,
    url.replace('principal=alice', 'principal=mallory&principal=alice'),
    url.replace('principal=alice', 'principal=mallory'),
    `${url}#`,
    url.replace(host, `${host}:8443`),
    url.replace(host, `${host}.`),
    url.replace(host, `user@${host}`),
    url.replace(host, 'any.mcp-events-polyfill.invalid'),
  ]
  for (const [n, variant] of variants.entries()) {
    // 1 人では 3 回までしか試せない。
    const server = askDirectlyAs(`mallory-${n}`)
    const destination = { url: variant, secret: generateWebhookSecret() }
    await expect(server.subscribeWebhook(target, destination)).rejects.toThrow(
      'verification failed',
    )
  }
  await create('牛乳')
  expect(notified).toMatchObject([{ principal: 'alice' }])
})

it('自分に届いた署名付きの webhook を、他人の宛先に送り直しても断られる', async () => {
  const { bridge, create, notified, sent, send } = startServer()
  await bridge.subscribe(target, alice)
  const { url } = sent[0]!
  await bridge.unsubscribe(target, alice)
  await bridge.subscribe(target, mallory)
  await create('牛乳')
  expect(await send!({ ...sent.at(-1)!, url })).toMatchObject({ status: 401 })
  expect(notified).toMatchObject([{ principal: 'mallory' }])
})

it('署名のない webhook、署名の後に書き換えた webhook、古い webhook は、断られる', async () => {
  const { bridge, create, notified, sent, send } = startServer()
  await bridge.subscribe(target, alice)
  await create('牛乳')
  const real = sent.at(-1)!
  const fiveMinutesAgo = String(Number(real.headers['webhook-timestamp']) - 301)
  const old = { ...real, headers: { ...real.headers, 'webhook-timestamp': fiveMinutesAgo } }
  expect(await send!(old)).toMatchObject({ status: 400 })
  const altered = { ...real, body: real.body.replace('牛乳', '偽物') }
  expect(altered.body).not.toBe(real.body)
  expect(await send!(altered)).toMatchObject({ status: 401 })
  expect(await send!({ ...real, headers: {} })).toMatchObject({ status: 400 })
  expect(notified).toHaveLength(1)
})

it('他人の宛先を計算して、確認を失敗させ続けても、本人の購読は邪魔できない', async () => {
  // 攻撃者は、秘密の値のほかは全部知っている。
  const guess = startServer({ masterSecret: 'what-the-attacker-thinks-it-might-be' })
  await guess.bridge.subscribe(target, alice)
  const { url } = guess.sent[0]!

  const { bridge, askDirectlyAs } = startServer()
  // 1 人では 3 回までしか失敗できない。
  for (const attacker of ['m1', 'm2', 'm3', 'm4']) {
    for (const n of [1, 2, 3]) {
      const destination = { url: `${url}&n=${attacker}${n}`, secret: generateWebhookSecret() }
      await askDirectlyAs(attacker)
        .subscribeWebhook(target, destination)
        .catch(() => {})
    }
  }
  await bridge.subscribe(target, alice)
})
