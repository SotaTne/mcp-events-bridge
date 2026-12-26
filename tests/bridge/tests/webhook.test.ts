import { deriveWebhookSecrets } from '@mcp-events-bridge/tools'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { authOf } from '../app/server'
import { createWebhookApp } from '../app/webhook'

// 届き方によらない動き（利用者の確認、読み取り、onNotifyFail など）は push.test.ts で確かめている。

const target = { name: 'todo.created', arguments: { project: '仕事' } }
const alice = authOf('alice')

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

// SDK は受信先の確認を、ホスト名ごとに 1 分 10 件までに制限している。
it('1 分に 11 人以上が購読しても断られない', async () => {
  const { bridge } = createWebhookApp().startProcess()
  const users = Array.from({ length: 11 }, (_, index) => authOf(`user${index}`))
  await Promise.all(users.map((user) => bridge.subscribe(target, user)))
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

describe('1 件の失敗', () => {
  const failure = new Error('down')

  it('保存に失敗すると、サーバーが送り直す', async () => {
    const put = vi.fn().mockRejectedValueOnce(failure)
    const notify = vi.fn()
    const { startProcess, errors } = createWebhookApp({
      store: { put, get: async () => null },
      notify,
    })
    const { bridge, emit } = startProcess()
    await bridge.subscribe(target, alice)
    await emit('alice', '1')
    expect(put).toHaveBeenCalledTimes(2)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(errors).toEqual([failure])
  })

  it('通知に失敗しても、保存できているので送り直さない', async () => {
    const notify = vi.fn().mockRejectedValue(failure)
    const { startProcess, errors } = createWebhookApp({ notify })
    const { bridge, emit } = startProcess()
    await bridge.subscribe(target, alice)
    await emit('alice', '1')
    expect(notify).toHaveBeenCalledTimes(1)
    expect(errors).toEqual([failure])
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
    const app = createWebhookApp()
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
    return { ...app, outcome }
  }
  const terminated = { type: 'terminated', error: { code: -32012, message: 'forged' } }

  it('正しい鍵で署名されていなければ断り、何も伝えない', async () => {
    const guessed = deriveWebhookSecrets('a-guessed-secret-of-32-characters')
    const { outcome, ends } = await postToAlice(terminated, guessed.forUrl)
    expect(outcome).toMatchObject({ status: 401 })
    expect(ends).toEqual([])
  })

  it('取りこぼしの知らせは onError に届く', async () => {
    const secrets = deriveWebhookSecrets('a-master-secret-of-32-characters')
    const { outcome, errors } = await postToAlice({ type: 'gap', cursor: null }, secrets.forUrl)
    expect(outcome).toMatchObject({ status: 204 })
    expect(errors).toMatchObject([{ message: 'Some todo.created events may have been missed' }])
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
