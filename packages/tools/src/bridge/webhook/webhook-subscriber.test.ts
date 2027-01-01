import type { EventPipe } from '@mcp-events-polyfill/pipe'
import { EventsError } from '@modelcontextprotocol/client/ext/events'
import type { AuthInfo } from '@modelcontextprotocol/server'
import {
  InMemoryWebhookSubscriptionStore,
  type WebhookSubscriptionRecord,
} from '@modelcontextprotocol/server/ext/events'
import { describe, expect, it, vi } from 'vitest'
import { signedWebhook } from '../../webhook/signed-webhook'
import type { EventDelivery } from '../event-delivery'
import type { CursorStore, WebhookSubscriptionStoreByPrincipal } from '../types'
import { createWebhookSubscriber } from './webhook-subscriber'
import { webhookUrlOf } from './webhook-url'

const target = { name: 'todo.created', arguments: { project: '仕事' } }
const aliceOnCodex = { principal: 'alice', destination: 'codex' }
const bobOnCodex = { principal: 'bob', destination: 'codex' }
const housework = { name: 'todo.created', arguments: { project: '家事' } }
const masterSecret = 'a-master-secret-of-32-characters'
const failure = new Error('down')
const notFound = new EventsError('notFound', 'no such subscription')

const signedInAs = (user: string): AuthInfo => ({ clientId: user, token: user, scopes: [] })
const alice = signedInAs('alice')

const event = {
  eventId: '1',
  name: 'todo.created',
  timestamp: '2026-01-01T00:00:00Z',
  data: { title: '牛乳' },
  cursor: '5',
}
const gap = { type: 'gap', cursor: '9' }
const terminated = { type: 'terminated', error: { code: -32012, message: 'revoked' } }

/** Remembers one cursor, as every test here has one subscription at most. */
function createCursorStore(cursor: string | null = null) {
  let current = cursor
  return {
    get: vi.fn<CursorStore['get']>(async () => current),
    put: vi.fn<CursorStore['put']>(async (_, next) => void (current = next)),
    delete: vi.fn<CursorStore['delete']>(async () => void (current = null)),
    current: () => current,
  }
}

function setUp({
  cursorStore,
  webhookStore = new InMemoryWebhookSubscriptionStore(),
}: { cursorStore?: CursorStore; webhookStore?: InMemoryWebhookSubscriptionStore } = {}) {
  type Granted = Awaited<ReturnType<EventPipe['subscribeWebhook']>>
  const server = {
    subscribeWebhook: vi.fn<EventPipe['subscribeWebhook']>(async (): Promise<Granted> => ({
      id: 'sub_1',
      cursor: null,
      refreshBefore: null,
    })),
    unsubscribeWebhook: vi.fn<EventPipe['unsubscribeWebhook']>(async () => ({})),
    list: vi.fn<EventPipe['list']>(async () => ({
      events: ['todo.created', 'todo.viewed'].map((name) => ({
        name,
        delivery: ['webhook'],
        inputSchema: {},
        payloadSchema: {},
      })),
    })),
  }
  const pipeOf = vi.fn<(authInfo: AuthInfo | undefined) => EventPipe>(
    () => server as Partial<EventPipe> as EventPipe,
  )
  const told = {
    deliver: vi.fn<EventDelivery['deliver']>(async () => {}),
    reportGap: vi.fn<EventDelivery['reportGap']>(async () => {}),
    reportEnd: vi.fn<EventDelivery['reportEnd']>(async () => {}),
    onError: vi.fn(),
  }
  const createSubscriber = () =>
    createWebhookSubscriber({ pipeOf, masterSecret, webhookStore, cursorStore, ...told })
  const subscriber = createSubscriber()

  /** The server sends to the URL it was given. It arrives at a process that did not subscribe. */
  async function send(content: object, { signedWith }: { signedWith?: string } = {}) {
    const { url, secret } = server.subscribeWebhook.mock.lastCall![1]
    return createSubscriber().createWebhookSender()({
      url,
      ...(await signedWebhook(signedWith ?? secret, 'sub_1', content)),
      trusted: false,
      signal: new AbortController().signal,
    })
  }
  return { ...server, ...told, ...subscriber, pipeOf, webhookStore, send }
}

describe('購読と解除', () => {
  it('本人としてサーバーに頼み、いつまで続くかを答える', async () => {
    const { subscribe, unsubscribe, subscribeWebhook, unsubscribeWebhook, pipeOf } = setUp()
    subscribeWebhook.mockResolvedValue({
      id: 'sub_1',
      cursor: null,
      refreshBefore: '2026-01-01T00:10:00Z',
    })
    expect(await subscribe(aliceOnCodex, { ...target, maxAgeMs: 1 }, alice)).toEqual({
      expiresAt: new Date('2026-01-01T00:10:00Z'),
    })
    const [params, { url }] = subscribeWebhook.mock.lastCall!
    expect(params).toMatchObject({ ...target, maxAgeMs: 1 })
    expect(await unsubscribe(aliceOnCodex, target, alice)).toBe(true)
    expect(unsubscribeWebhook.mock.calls).toEqual([[target, url]])
    expect(pipeOf.mock.calls).toEqual([[alice], [alice]])
  })

  it('解除できたら、本人が終わらせたと伝える', async () => {
    const { unsubscribe, reportEnd } = setUp()
    await unsubscribe(aliceOnCodex, target, alice)
    expect(reportEnd.mock.calls).toEqual([[{ ...aliceOnCodex, ...target, reason: 'unsubscribed' }]])
  })

  it('サーバーにない購読を解除しても、終わったとは伝えない', async () => {
    const { unsubscribe, unsubscribeWebhook, reportEnd } = setUp()
    unsubscribeWebhook.mockRejectedValue(notFound)
    expect(await unsubscribe(aliceOnCodex, target, alice)).toBe(false)
    expect(reportEnd).not.toHaveBeenCalled()
  })

  it('解除に失敗したら、その失敗で断る。まだ続いているので、終わったとは伝えず、位置も残す', async () => {
    const cursorStore = createCursorStore('5')
    const { unsubscribe, unsubscribeWebhook, reportEnd } = setUp({ cursorStore })
    unsubscribeWebhook.mockRejectedValue(failure)
    await expect(unsubscribe(aliceOnCodex, target, alice)).rejects.toBe(failure)
    expect(reportEnd).not.toHaveBeenCalled()
    expect(cursorStore.current()).toBe('5')
  })
})

// サーバーは、1 人が同時に始める購読を 3 つまでしか受け付けない。
describe('順番', () => {
  it('同じ人の購読と解除は、前の返事を待って、頼んだ順に頼む', async () => {
    const { subscribe, unsubscribe, subscribeWebhook, unsubscribeWebhook } = setUp()
    const log: string[] = []
    const answerSlowly = async (request: string) => {
      log.push(request)
      await new Promise((resolve) => setTimeout(resolve, 20))
      log.push('返事')
    }
    subscribeWebhook.mockImplementation(async ({ arguments: args }) => {
      await answerSlowly(`${args?.project} を購読`)
      return { id: 'sub_1', cursor: null, refreshBefore: null }
    })
    unsubscribeWebhook.mockImplementation(async ({ arguments: args }) => {
      await answerSlowly(`${args?.project} を解除`)
      return {}
    })
    await Promise.all([
      subscribe(aliceOnCodex, target, alice),
      subscribe(aliceOnCodex, housework, alice),
      unsubscribe(aliceOnCodex, target, alice),
    ])
    expect(log).toEqual(['仕事 を購読', '返事', '家事 を購読', '返事', '仕事 を解除', '返事'])
  })

  it('返事が来ない人がいても、ほかの人は購読できる', async () => {
    const { subscribe, subscribeWebhook } = setUp()
    subscribeWebhook.mockReturnValueOnce(new Promise(() => {}))
    void subscribe(aliceOnCodex, target, alice)
    await vi.waitFor(() => expect(subscribeWebhook).toHaveBeenCalledTimes(1))
    await subscribe(bobOnCodex, target, signedInAs('bob'))
  })

  it('1 つ断られても、次は購読できる', async () => {
    const { subscribe, subscribeWebhook } = setUp()
    subscribeWebhook.mockRejectedValueOnce(failure)
    const refused = expect(subscribe(aliceOnCodex, target, alice)).rejects.toBe(failure)
    await subscribe(aliceOnCodex, housework, alice)
    await refused
  })
})

// 購読したのとは別のプロセスに届く。
describe('サーバーから届いたもの', () => {
  it('イベントは、購読した人に渡す', async () => {
    const { subscribe, send, deliver } = setUp()
    await subscribe(aliceOnCodex, target, alice)
    expect(await send(event)).toMatchObject({ status: 204 })
    expect(deliver.mock.calls).toEqual([[aliceOnCodex, target, event]])
  })

  it('渡せなければ、onError に伝えて失敗を返し、サーバーに送り直してもらう。位置は進めない', async () => {
    const cursorStore = createCursorStore('4')
    const { subscribe, send, deliver, onError } = setUp({ cursorStore })
    await subscribe(aliceOnCodex, target, alice)
    deliver.mockRejectedValue(failure)
    await expect(send(event)).rejects.toBe(failure)
    expect(onError.mock.calls).toEqual([[failure]])
    expect(cursorStore.current()).toBe('4')
  })

  it('抜けたという知らせは、誰のどの購読かを伝える', async () => {
    const { subscribe, send, reportGap } = setUp()
    await subscribe(aliceOnCodex, target, alice)
    await send(gap)
    expect(reportGap.mock.calls).toEqual([[{ ...aliceOnCodex, ...target }]])
  })

  // 応答した後に処理が止まる環境では、待たなければ送れない。
  it.each([
    ['抜けた', gap, 'reportGap'],
    ['終わった', terminated, 'reportEnd'],
  ] as const)('伝え終わってから、サーバーに答える: %s', async (_, content, report) => {
    const { subscribe, send, ...told } = setUp()
    await subscribe(aliceOnCodex, target, alice)
    let finish!: () => void
    told[report].mockReturnValue(new Promise<void>((resolve) => (finish = resolve)))
    let answered = false
    const answer = send(content).then(() => (answered = true))
    await vi.waitFor(() => expect(told[report]).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(answered).toBe(false)
    finish()
    await answer
  })

  it('終わったという知らせは、誰のどの購読かを、理由とともに伝える', async () => {
    const { subscribe, send, reportEnd } = setUp()
    await subscribe(aliceOnCodex, target, alice)
    await send(terminated)
    const error = expect.objectContaining({ message: 'revoked' })
    expect(reportEnd.mock.calls).toEqual([
      [{ ...aliceOnCodex, ...target, reason: 'terminated', error }],
    ])
  })

  it.each([
    ['イベント', event],
    ['抜けた', gap],
    ['終わった', terminated],
  ])('署名の鍵が違えば断り、何も伝えず、位置も変えない: %s', async (_, content) => {
    const cursorStore = createCursorStore('4')
    const { subscribe, send, deliver, reportGap, reportEnd } = setUp({ cursorStore })
    await subscribe(aliceOnCodex, target, alice)
    const signedWith = `whsec_${btoa('a-guessed-secret-of-32-characters')}`
    expect(await send(content, { signedWith })).toMatchObject({ status: 401 })
    for (const told of [deliver, reportGap, reportEnd]) expect(told).not.toHaveBeenCalled()
    expect(cursorStore.current()).toBe('4')
  })
})

describe('cursorStore: どこまで届いたかを覚える', () => {
  it.each<[string, { cursor?: string | null }, string | null]>([
    ['何も言わなければ、覚えた位置', {}, '5'],
    ['位置を言えば、そこ', { cursor: '2' }, '2'],
    ['null なら、今', { cursor: null }, null],
  ])('どこから始めるか: %s', async (_, position, expected) => {
    const { subscribe, subscribeWebhook } = setUp({ cursorStore: createCursorStore('5') })
    await subscribe(aliceOnCodex, { ...target, ...position }, alice)
    expect(subscribeWebhook.mock.lastCall![0].cursor).toBe(expected)
  })

  it('覚える場所は購読ごとに違い、読むのも書くのも消すのも同じ場所', async () => {
    const cursorStore = createCursorStore()
    const { subscribe, unsubscribe, send } = setUp({ cursorStore })
    await subscribe(aliceOnCodex, target, alice)
    await send(event)
    await unsubscribe(aliceOnCodex, target, alice)
    const [key] = cursorStore.get.mock.calls[0]!
    expect(cursorStore.put.mock.calls).toEqual([[key, '5']])
    expect(cursorStore.delete.mock.calls).toEqual([[key]])
    await subscribe(aliceOnCodex, housework, alice)
    expect(cursorStore.get.mock.lastCall![0]).not.toBe(key)
  })

  it.each<[string, (app: ReturnType<typeof setUp>) => Promise<unknown>, string | null]>([
    ['購読の返事の位置を覚える', async () => {}, '3'],
    ['イベントの位置を覚える', ({ send }) => send(event), '5'],
    ['抜けた後の位置を覚える', ({ send }) => send(gap), '9'],
    ['位置のないイベントでは変えない', ({ send }) => send({ ...event, cursor: null }), '3'],
    ['終わったら忘れる', ({ send }) => send(terminated), null],
    ['解除したら忘れる', ({ unsubscribe }) => unsubscribe(aliceOnCodex, target, alice), null],
    [
      '期限が切れて、サーバーにない購読を解除しても忘れる',
      ({ unsubscribe, unsubscribeWebhook }) => {
        unsubscribeWebhook.mockRejectedValue(notFound)
        return unsubscribe(aliceOnCodex, target, alice)
      },
      null,
    ],
  ])('%s', async (_, happen, expected) => {
    const cursorStore = createCursorStore()
    const app = setUp({ cursorStore })
    app.subscribeWebhook.mockResolvedValue({ id: 'sub_1', cursor: '3', refreshBefore: null })
    await app.subscribe(aliceOnCodex, target, alice)
    await happen(app)
    expect(cursorStore.current()).toBe(expected)
  })

  it('位置を読めなければ、取りこぼしたまま続けずに断る', async () => {
    const cursorStore = createCursorStore()
    cursorStore.get.mockRejectedValue(failure)
    const { subscribe, subscribeWebhook } = setUp({ cursorStore })
    await expect(subscribe(aliceOnCodex, target, alice)).rejects.toBe(failure)
    expect(subscribeWebhook).not.toHaveBeenCalled()
  })

  it('位置を書けなくても、イベントは受け取ったと答え、onError に伝える', async () => {
    const cursorStore = createCursorStore()
    const { subscribe, send, onError } = setUp({ cursorStore })
    await subscribe(aliceOnCodex, target, alice)
    cursorStore.put.mockRejectedValue(failure)
    expect(await send(event)).toMatchObject({ status: 204 })
    expect(onError.mock.calls).toEqual([[failure]])
  })

  it('位置を消せなくても、解除でき、onError に伝える', async () => {
    const cursorStore = createCursorStore()
    cursorStore.delete.mockRejectedValue(failure)
    const { unsubscribe, onError, reportEnd } = setUp({ cursorStore })
    expect(await unsubscribe(aliceOnCodex, target, alice)).toBe(true)
    expect(reportEnd).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls).toEqual([[failure]])
  })
})

// 位置を頼まない更新では、サーバーは毎回「抜けた」と答えることがある。本当に抜けたら、別に知らせが届く。
it.each([
  ['頼んだ位置からの分がもうなければ、抜けたと伝える', '2', [[{ ...aliceOnCodex, ...target }]]],
  ['位置を頼んでいなければ、伝えない', undefined, []],
])('%s', async (_, cursor, expected) => {
  const { subscribe, subscribeWebhook, reportGap } = setUp()
  subscribeWebhook.mockResolvedValue({
    id: 'sub_1',
    cursor: '3',
    refreshBefore: null,
    truncated: true,
  })
  await subscribe(aliceOnCodex, { ...target, cursor }, alice)
  expect(reportGap.mock.calls).toEqual(expected)
})

it('抜けたと伝えられた所から、同じ人が購読し直せる', async () => {
  const { subscribe, subscribeWebhook, reportGap } = setUp()
  const granted = { id: 'sub_1', cursor: '3', refreshBefore: null }
  subscribeWebhook.mockResolvedValueOnce({ ...granted, truncated: true })
  reportGap.mockImplementation(async () => {
    await subscribe(aliceOnCodex, housework, alice)
  })
  await subscribe(aliceOnCodex, { ...target, cursor: '2' }, alice)
  expect(subscribeWebhook).toHaveBeenCalledTimes(2)
})

describe('今ある購読', () => {
  const justNow = Date.now()
  const inOneHour = justNow + 3600_000
  const times = { createdAt: new Date(justNow), expiresAt: new Date(inOneHour) }
  const viewed = { name: 'todo.viewed', arguments: {} }

  /** What the server remembers of a subscription. */
  const recordOf = (url: string, rest: Partial<WebhookSubscriptionRecord> = {}) => ({
    id: url,
    principal: 'alice',
    ...target,
    url,
    secret: '',
    createdAt: justNow,
    expiresAt: inOneHour,
    ...rest,
  })

  it('どの種類でも、サーバーが覚えている本人の購読だけを、始まりと期限と一緒に答える', async () => {
    const { subscriptionsOf, webhookStore, pipeOf } = setUp()
    await webhookStore.put(recordOf(await webhookUrlOf(aliceOnCodex, target, masterSecret)))
    await webhookStore.put(recordOf(await webhookUrlOf(aliceOnCodex, viewed, masterSecret), viewed))
    await webhookStore.put(
      recordOf(await webhookUrlOf(bobOnCodex, target, masterSecret), { principal: 'bob' }),
    )
    expect(await subscriptionsOf('alice', alice)).toEqual([
      { ...target, destination: 'codex', delivery: 'webhook', ...times },
      { ...viewed, destination: 'codex', delivery: 'webhook', ...times },
    ])
    expect(pipeOf.mock.calls).toEqual([[alice]])
  })

  it('同じ人の購読は、届け先が違っても、どこに届くかと一緒に答える', async () => {
    const { subscriptionsOf, webhookStore } = setUp()
    const aliceAnywhere = { principal: 'alice' }
    await webhookStore.put(recordOf(await webhookUrlOf(aliceOnCodex, target, masterSecret)))
    await webhookStore.put(
      recordOf(await webhookUrlOf(aliceAnywhere, viewed, masterSecret), viewed),
    )
    expect(await subscriptionsOf('alice', alice)).toMatchObject([
      { ...target, destination: 'codex' },
      { ...viewed, destination: undefined },
    ])
  })

  it('MCP Events に対応したクライアントが自分で始めた購読は、入れない', async () => {
    const { subscriptionsOf, webhookStore } = setUp()
    await webhookStore.put(recordOf('https://client.example/hooks?principal=alice'))
    expect(await subscriptionsOf('alice', alice)).toEqual([])
  })

  it('秘密の値を変えたら、前の値で始めた購読は、もう届かないので入れない', async () => {
    const { subscriptionsOf, webhookStore } = setUp()
    await webhookStore.put(
      recordOf(await webhookUrlOf(aliceOnCodex, target, 'the-master-secret-before-this-one')),
    )
    expect(await subscriptionsOf('alice', alice)).toEqual([])
  })

  it('期限を過ぎた購読は、サーバーがまだ覚えていても入れない', async () => {
    const { subscriptionsOf, webhookStore } = setUp()
    const url = await webhookUrlOf(aliceOnCodex, target, masterSecret)
    await webhookStore.put(recordOf(url, { expiresAt: Date.now() - 1 }))
    expect(await subscriptionsOf('alice', alice)).toEqual([])
  })

  it('保存先が利用者ごとに読めるなら、全員分は読まない', async () => {
    const ofAlice = [
      recordOf(await webhookUrlOf(aliceOnCodex, target, masterSecret)),
      recordOf('https://client.example/hooks'),
    ]
    const asked: string[] = []
    class DatabaseStore
      extends InMemoryWebhookSubscriptionStore
      implements WebhookSubscriptionStoreByPrincipal
    {
      async *listWebhookSubscriptionsByPrincipal(principal: string) {
        asked.push(principal)
        yield* ofAlice
      }
    }
    const webhookStore = new DatabaseStore()
    const listEveryones = vi.spyOn(webhookStore, 'listByName')
    const { subscriptionsOf } = setUp({ webhookStore })
    expect(await subscriptionsOf('alice', alice)).toEqual([
      { ...target, destination: 'codex', delivery: 'webhook', ...times },
    ])
    expect(asked).toEqual(['alice'])
    expect(listEveryones).not.toHaveBeenCalled()
  })

  it('読めなければ、購読がないとは答えずに断る', async () => {
    const { subscriptionsOf, webhookStore } = setUp()
    vi.spyOn(webhookStore, 'listByName').mockImplementation(() => {
      throw failure
    })
    await expect(subscriptionsOf('alice', alice)).rejects.toBe(failure)
  })
})
