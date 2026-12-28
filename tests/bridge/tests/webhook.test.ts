import { deriveWebhookSecrets } from '@mcp-events-polyfill/tools'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { authOf } from '../app/server'
import { createWebhookApp } from '../app/webhook'

// 1 件ずつの扱いや断り方は packages/tools/src/bridge の単体テストで、ここではつないだ動きを確かめる。

const target = { name: 'todo.created', arguments: { project: '仕事' } }
const alice = authOf('alice')

function createCursorStore() {
  const cursors = new Map<string, string>()
  return {
    get: vi.fn(async (key: string) => cursors.get(key) ?? null),
    put: vi.fn(async (key: string, cursor: string) => void cursors.set(key, cursor)),
    delete: vi.fn(async (key: string) => void cursors.delete(key)),
  }
}

afterEach(() => {
  vi.useRealTimers()
})

it('本人のイベントだけを保存して id を知らせ、解除すると止まる', async () => {
  const { startProcess, notified, errors } = createWebhookApp()
  const { bridge, emit } = startProcess()
  await bridge.subscribe(target, alice)
  await emit('mallory', '他人のタスク')
  await emit('alice', '自分のタスク')
  expect(notified).toMatchObject([{ principal: 'alice' }])
  expect(await bridge.read(notified[0]!.id, alice)).toMatchObject({
    name: 'todo.created',
    data: { owner: 'alice', title: '自分のタスク' },
  })

  await bridge.unsubscribe(target, alice)
  await emit('alice', '解除後')
  expect(notified).toHaveLength(1)
  await expect(bridge.unsubscribe(target, alice)).rejects.toThrow('Not subscribed')
  expect(errors).toEqual([])
})

it('購読したのとは別のプロセスでも、配信、更新、読み取り、解除ができる', async () => {
  const { startProcess, notified, ends } = createWebhookApp()
  await startProcess().bridge.subscribe(target, alice)
  await startProcess().emit('alice', '1')
  await startProcess().bridge.subscribe(target, alice)
  await startProcess().emit('alice', '2')
  const read = notified.map(({ id }) => startProcess().bridge.read(id, alice))
  expect(await Promise.all(read)).toMatchObject([
    { data: { title: '1' } },
    { data: { title: '2' } },
  ])
  expect(ends).toEqual([])

  await startProcess().bridge.unsubscribe(target, alice)
  await startProcess().emit('alice', '解除後')
  expect(notified).toHaveLength(2)
})

it('refreshBefore はサーバーの期限で、購読し直すと延びる', async () => {
  const now = Date.parse('2026-01-01T00:00:00Z')
  vi.useFakeTimers({ toFake: ['Date'], now })
  const { bridge } = createWebhookApp().startProcess()
  expect(await bridge.subscribe(target, alice)).toEqual({
    name: 'todo.created',
    refreshBefore: '2026-01-01T00:10:00.000Z',
  })
  vi.setSystemTime(now + 60_000)
  expect(await bridge.subscribe(target, alice)).toMatchObject({
    refreshBefore: '2026-01-01T00:11:00.000Z',
  })
})

// SDK は受信先の確認を、ホスト名ごとに 1 分 10 件、1 人が同時に 3 件までに制限している。
it('1 人が 11 個以上を一度に購読しても断られない', async () => {
  const { bridge } = createWebhookApp().startProcess()
  const projects = Array.from({ length: 11 }, (_, index) => String(index))
  await Promise.all(
    projects.map((project) =>
      bridge.subscribe({ name: 'todo.created', arguments: { project } }, alice),
    ),
  )
})

it('arguments が URL に入らないほど長ければ、理由を伝えて断る', async () => {
  const { bridge } = createWebhookApp().startProcess()
  const long = { name: 'todo.created', arguments: { project: 'あ'.repeat(1000) } }
  await expect(bridge.subscribe(long, alice)).rejects.toThrow('arguments are too long')
})

describe('onSubscriptionEnd: 誰のどの購読が終わったかを、別のプロセスでも伝える', () => {
  type Process = ReturnType<ReturnType<typeof createWebhookApp>['startProcess']>

  it.each<[string, (process: Process) => Promise<void>, object]>([
    [
      '本人が解除した',
      ({ bridge }) => bridge.unsubscribe(target, alice),
      { reason: 'unsubscribed' },
    ],
    [
      'サーバーが終わらせた',
      ({ terminate }) => terminate(),
      { reason: 'terminated', error: expect.objectContaining({ message: 'revoked' }) },
    ],
  ])('%s', async (_, triggerEnd, reason) => {
    const { startProcess, ends } = createWebhookApp()
    await startProcess().bridge.subscribe(target, alice)
    await triggerEnd(startProcess())
    expect(ends).toEqual([{ principal: 'alice', ...target, ...reason }])
  })
})

it('保存に失敗すると、サーバーが送り直す', async () => {
  const failure = new Error('down')
  const put = vi.fn().mockRejectedValueOnce(failure)
  const notify = vi.fn()
  const store = { put, get: async () => null }
  const { startProcess, errors } = createWebhookApp({ store, notify })
  const { bridge, emit } = startProcess()
  await bridge.subscribe(target, alice)
  await emit('alice', '1')
  expect(put).toHaveBeenCalledTimes(2)
  expect(notify).toHaveBeenCalledTimes(1)
  expect(errors).toEqual([failure])
})

describe('cursorStore: どこまで届いたかを覚え、サーバーが止まっていた間の分も受け取る', () => {
  const subscription = { name: 'todo.completed' }

  const letSubscriptionsLapse = () =>
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 3_600_000 })

  /** alice が購読しているサーバー。止めて起動し直せる。 */
  async function subscribeAlice(cursorStore = createCursorStore()) {
    const app = createWebhookApp({ cursorStore })
    let process = app.startProcess()
    await process.bridge.subscribe(subscription, alice)
    return {
      ...app,
      process,
      /** 止まっている間に 1 件起き、起動し直してから alice が更新する。 */
      async restart({ meanwhile, ...params }: { meanwhile: string; cursor?: null }) {
        process.stop()
        app.completed.push(meanwhile)
        process = app.startProcess()
        await process.bridge.subscribe({ ...subscription, ...params }, alice)
      },
      /** ここまでに届いたもの。`last` が届くまで待つ。 */
      async titlesUntil(last: string) {
        const titles = () => Array.from(app.kept.values(), ({ data }) => data.title)
        await vi.waitFor(() => expect(titles()).toContain(last))
        return titles()
      },
    }
  }

  it('止まっていた間の分が 1 回ずつ届く', async () => {
    const { restart, titlesUntil, errors } = await subscribeAlice()
    await restart({ meanwhile: '1' })
    expect(await titlesUntil('1')).toEqual(['1'])
    await restart({ meanwhile: '2' })
    expect(await titlesUntil('2')).toEqual(['1', '2'])
    expect(errors).toEqual([])
  })

  it('期限が切れた後、今からと頼めば、覚えた位置からは始めない', async () => {
    const { restart, completed, titlesUntil } = await subscribeAlice()
    letSubscriptionsLapse()
    await restart({ meanwhile: '切れていた間', cursor: null })
    completed.push('その後')
    expect(await titlesUntil('その後')).toEqual(['その後'])
  })

  type Process = Awaited<ReturnType<typeof subscribeAlice>>['process']
  it.each<[string, (process: Process) => Promise<void>]>([
    ['本人が解除した', ({ bridge }) => bridge.unsubscribe(subscription, alice)],
    ['サーバーが終わらせた', ({ terminate }) => terminate()],
    [
      '期限が切れた後に本人が解除した',
      async ({ bridge }) => {
        letSubscriptionsLapse()
        await expect(bridge.unsubscribe(subscription, alice)).rejects.toThrow('Not subscribed')
      },
    ],
  ])('終わった購読の続きからは始めない: %s', async (_, end) => {
    const { process, restart, completed, titlesUntil } = await subscribeAlice()
    await end(process)
    await restart({ meanwhile: '終わった後' })
    completed.push('また購読した後')
    expect(await titlesUntil('また購読した後')).toEqual(['また購読した後'])
  })

  it('位置を読めなければ、取りこぼしたまま続けずに断る', async () => {
    const cursorStore = createCursorStore()
    cursorStore.get.mockRejectedValue(new Error('down'))
    await expect(subscribeAlice(cursorStore)).rejects.toThrow('down')
  })

  it('位置を書けなくても、イベントは 1 回で受け取り、onError に伝える', async () => {
    const cursorStore = createCursorStore()
    const { completed, titlesUntil, errors } = await subscribeAlice(cursorStore)
    const failure = new Error('down')
    cursorStore.put.mockRejectedValue(failure)
    completed.push('1')
    await titlesUntil('1')
    completed.push('2')
    expect(await titlesUntil('2')).toEqual(['1', '2'])
    expect(errors).toContain(failure)
  })

  it('位置を消せなくても、解除でき、onError に伝える', async () => {
    const cursorStore = createCursorStore()
    const { process, ends, errors } = await subscribeAlice(cursorStore)
    const failure = new Error('down')
    cursorStore.delete.mockRejectedValue(failure)
    await process.bridge.unsubscribe(subscription, alice)
    expect(ends).toMatchObject([{ reason: 'unsubscribed' }])
    expect(errors).toEqual([failure])
  })
})

describe('頼んだ位置からの分がもうないとき', () => {
  const missed = { message: 'Some todo.completed events may have been missed' }

  it('onError に伝える', async () => {
    const { startProcess, errors } = createWebhookApp()
    await startProcess().bridge.subscribe({ name: 'todo.completed', cursor: 'unknown' }, alice)
    expect(errors).toMatchObject([missed])
  })

  it('位置を頼んでいなければ、更新のたびに繰り返し伝えることはしない', async () => {
    const store = { put: () => Promise.reject(new Error('down')), get: async () => null }
    const { startProcess, completed, errors } = createWebhookApp({ store })
    const { bridge, settled } = startProcess()
    completed.push('届けられない')
    await bridge.subscribe({ name: 'todo.completed', cursor: '0' }, alice)
    await settled()
    await bridge.subscribe({ name: 'todo.completed' }, alice)
    await bridge.subscribe({ name: 'todo.completed' }, alice)
    expect(errors).not.toContainEqual(expect.objectContaining(missed))
  })
})

/** Signs as a server does by the Standard Webhooks specification. */
async function sign(secret: string, text: string): Promise<string> {
  const bytes = Uint8Array.from(atob(secret.slice('whsec_'.length)), (c) => c.charCodeAt(0))
  const algorithm = { name: 'HMAC', hash: 'SHA-256' }
  const key = await crypto.subtle.importKey('raw', bytes, algorithm, false, ['sign'])
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text))
  return btoa(String.fromCharCode(...new Uint8Array(mac)))
}

describe('Bridge の URL に直接届いたもの', () => {
  /** alice の URL に届く webhook。署名の鍵だけを選べる。 */
  async function postToAlice(body: object, secretOf: (url: string) => Promise<string>) {
    const cursorStore = createCursorStore()
    const app = createWebhookApp({ cursorStore })
    const { bridge, send } = app.startProcess()
    await bridge.subscribe(target, alice)
    const { url, headers } = app.sent[0]!
    const id = 'msg_test'
    const timestamp = String(Math.floor(Date.now() / 1000))
    const text = JSON.stringify(body)
    const signature = await sign(await secretOf(url), `${id}.${timestamp}.${text}`)
    const outcome = await send({
      url,
      headers: {
        ...headers,
        'webhook-id': id,
        'webhook-timestamp': timestamp,
        'webhook-signature': `v1,${signature}`,
      },
      body: text,
      trusted: false,
      signal: new AbortController().signal,
    })
    return { ...app, cursorStore, outcome }
  }
  const terminated = { type: 'terminated', error: { code: -32012, message: 'forged' } }

  it('正しい鍵で署名されていなければ断り、何も伝えない', async () => {
    const guessed = deriveWebhookSecrets('a-guessed-secret-of-32-characters')
    const { outcome, ends } = await postToAlice(terminated, guessed.forUrl)
    expect(outcome).toMatchObject({ status: 401 })
    expect(ends).toEqual([])
  })

  it('取りこぼしの知らせは onError に届き、次はその続きから始まる', async () => {
    const secrets = deriveWebhookSecrets('a-master-secret-of-32-characters')
    const gap = { type: 'gap', cursor: '9' }
    const { outcome, errors, cursorStore } = await postToAlice(gap, secrets.forUrl)
    expect(outcome).toMatchObject({ status: 204 })
    expect(errors).toMatchObject([{ message: 'Some todo.created events may have been missed' }])
    expect(cursorStore.put).toHaveBeenLastCalledWith(expect.any(String), '9')
  })
})

it('Bridge 以外に宛てた webhook は passthrough に渡す', async () => {
  const passthrough = vi.fn(async () => ({ status: 204, body: '' }))
  const { send } = createWebhookApp().startProcess({ passthrough })
  const request = {
    url: 'https://client.example/hooks',
    headers: {},
    body: '{}',
    trusted: false,
    signal: new AbortController().signal,
  }
  expect(await send(request)).toMatchObject({ status: 204 })
  expect(passthrough).toHaveBeenCalledWith(request)
})
