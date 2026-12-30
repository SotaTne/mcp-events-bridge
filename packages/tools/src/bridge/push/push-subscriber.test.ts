import type { EventPipe, PushParams, PushStream } from '@mcp-events-polyfill/pipe'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { EventOccurrence } from '@modelcontextprotocol/client/ext/events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventDelivery } from '../event-delivery'
import { createPushSubscriber } from './push-subscriber'

const now = Date.parse('2026-01-01T00:00:00Z')
const target = { name: 'todo.created', arguments: { project: '仕事' } }
const aliceOnCodex = { principal: 'alice', destination: 'codex' }
const bobOnCodex = { principal: 'bob', destination: 'codex' }
const ended = { ...aliceOnCodex, ...target }
const failure = new Error('down')

const signedInFor = (hours: number): AuthInfo => ({
  clientId: 'alice',
  token: `${hours} 時間`,
  scopes: [],
  expiresAt: now / 1000 + hours * 3600,
})
const alice = signedInFor(1)

const eventOf = (title: string): EventOccurrence => ({
  eventId: title,
  name: 'todo.created',
  timestamp: '2026-01-01T00:00:00Z',
  data: { title },
  cursor: null,
})

/** A server that opens a stream for each request. The test sends on it, or breaks it. */
function setUp() {
  const connections: {
    /** What the pipe asks before each request, so also when it reconnects. */
    authInfoNow: () => AuthInfo | undefined
    params: PushParams
    server: ReadableStreamDefaultController<EventOccurrence>
    cancel: ReturnType<typeof vi.fn<PushStream['cancel']>>
  }[] = []
  const subscribePush = vi.fn<(params: PushParams) => Promise<void>>(async () => {})
  const pipeOf = (authInfoNow: () => AuthInfo | undefined) =>
    ({
      async subscribePush(params) {
        authInfoNow()
        await subscribePush(params)
        let server!: ReadableStreamDefaultController<EventOccurrence>
        const events = new ReadableStream<EventOccurrence>({ start: (it) => void (server = it) })
        const cancel = vi.fn(async () => {})
        connections.push({ authInfoNow, params, server, cancel })
        return Object.assign(events.values(), { cursor: null, cancel })
      },
    }) as Partial<EventPipe> as EventPipe
  const told = {
    deliver: vi.fn<EventDelivery['deliver']>(async () => {}),
    reportGap: vi.fn<EventDelivery['reportGap']>(async () => {}),
    reportEnd: vi.fn<EventDelivery['reportEnd']>(async () => {}),
    onError: vi.fn(),
  }
  return { ...told, ...createPushSubscriber({ pipeOf, ...told }), subscribePush, connections }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now })
})
afterEach(() => {
  vi.useRealTimers()
})

it('1 件渡せなくても、onError に伝えて、次を渡す', async () => {
  const { subscribe, connections, deliver, onError, reportEnd } = setUp()
  deliver.mockRejectedValueOnce(failure)
  await subscribe(aliceOnCodex, target, alice)
  connections[0]!.server.enqueue(eventOf('1'))
  connections[0]!.server.enqueue(eventOf('2'))
  await vi.waitFor(() =>
    expect(deliver.mock.calls).toEqual([
      [aliceOnCodex, target, eventOf('1')],
      [aliceOnCodex, target, eventOf('2')],
    ]),
  )
  expect(onError.mock.calls).toEqual([[failure]])
  expect(reportEnd).not.toHaveBeenCalled()
})

it('サーバーが抜けたと言えば、誰のどの購読かを伝える', async () => {
  const { subscribe, connections, reportGap } = setUp()
  await subscribe(aliceOnCodex, target, alice)
  connections[0]!.params.onGap!('cursor')
  expect(reportGap.mock.calls).toEqual([[{ ...aliceOnCodex, ...target }]])
})

describe('同じ内容で購読し直す', () => {
  it('同時に頼んでも、サーバーに頼むのは 1 回だけ', async () => {
    const { subscribe, subscribePush, reportEnd } = setUp()
    await Promise.all([
      subscribe(aliceOnCodex, target, alice),
      subscribe(aliceOnCodex, target, alice),
    ])
    expect(subscribePush).toHaveBeenCalledTimes(1)
    expect(reportEnd).not.toHaveBeenCalled()
  })

  it('つなぎ直すときは、新しい認証を使う', async () => {
    const { subscribe, connections } = setUp()
    expect(await subscribe(aliceOnCodex, target, alice)).toEqual({
      expiresAt: new Date('2026-01-01T01:00:00Z'),
    })
    expect(await subscribe(aliceOnCodex, target, signedInFor(2))).toEqual({
      expiresAt: new Date('2026-01-01T02:00:00Z'),
    })
    vi.setSystemTime(now + 3600_000)
    expect(connections[0]!.authInfoNow()).toEqual(signedInFor(2))
  })

  it.each([
    ['期限切れの認証', target, signedInFor(0), 'expired'],
    ['始める位置', { ...target, cursor: 'x' }, signedInFor(2), 'Unsubscribe first'],
    ['古いものを飛ばす設定', { ...target, maxAgeMs: 1 }, signedInFor(2), 'Unsubscribe first'],
  ])('%sは断り、前の購読は前の認証のまま続く', async (_, params, authInfo, message) => {
    const { subscribe, connections, reportEnd } = setUp()
    await subscribe(aliceOnCodex, target, alice)
    await expect(subscribe(aliceOnCodex, params, authInfo)).rejects.toThrow(message)
    expect(connections[0]!.authInfoNow()).toEqual(alice)
    expect(connections[0]!.cancel).not.toHaveBeenCalled()
    expect(reportEnd).not.toHaveBeenCalled()
  })
})

describe('購読の終わり', () => {
  type SetUp = ReturnType<typeof setUp>

  it.each<[string, (setUp: SetUp) => unknown, object]>([
    [
      '本人が解除した',
      ({ unsubscribe }) => unsubscribe(aliceOnCodex, target, alice),
      { reason: 'unsubscribed' },
    ],
    [
      'サーバーが終わらせた',
      ({ connections }) => connections[0]!.server.error(failure),
      { reason: 'terminated', error: failure },
    ],
    [
      '期限が切れた後にイベントが届いた',
      ({ connections }) => {
        vi.setSystemTime(now + 3600_000)
        connections[0]!.server.enqueue(eventOf('期限の後'))
      },
      { reason: 'expired' },
    ],
    [
      '期限が切れた後につなぎ直そうとした',
      ({ connections }) => {
        vi.setSystemTime(now + 3600_000)
        expect(connections[0]!.authInfoNow).toThrow('expired')
      },
      { reason: 'expired' },
    ],
  ])('%s: 接続を閉じて 1 回だけ伝え、また購読できる', async (_, end, cause) => {
    const app = setUp()
    await app.subscribe(aliceOnCodex, target, alice)
    await end(app)
    await vi.waitFor(() => expect(app.reportEnd.mock.calls).toEqual([[{ ...ended, ...cause }]]))
    expect(app.connections[0]!.cancel).toHaveBeenCalledTimes(1)
    expect(app.deliver).not.toHaveBeenCalled()
    expect(await app.unsubscribe(aliceOnCodex, target, alice)).toBe(false)

    await app.subscribe(aliceOnCodex, target, signedInFor(2))
    expect(app.connections).toHaveLength(2)
    expect(app.reportEnd).toHaveBeenCalledTimes(1)
  })

  it('始めている途中に解除を頼むと、始まってから解除する', async () => {
    const { subscribe, unsubscribe, connections, reportEnd } = setUp()
    const [, existed] = await Promise.all([
      subscribe(aliceOnCodex, target, alice),
      unsubscribe(aliceOnCodex, target, alice),
    ])
    expect(existed).toBe(true)
    expect(connections[0]!.cancel).toHaveBeenCalledTimes(1)
    expect(reportEnd).toHaveBeenCalledTimes(1)
  })

  it('接続を閉じるのに失敗しても、解除でき、onError に伝える', async () => {
    const { subscribe, unsubscribe, connections, onError } = setUp()
    await subscribe(aliceOnCodex, target, alice)
    connections[0]!.cancel.mockRejectedValue(failure)
    expect(await unsubscribe(aliceOnCodex, target, alice)).toBe(true)
    expect(onError.mock.calls).toEqual([[failure]])
  })

  it('始められなかった購読は、終わったとは伝えず、また頼める', async () => {
    const { subscribe, subscribePush, connections, reportEnd } = setUp()
    await expect(subscribe(aliceOnCodex, target, signedInFor(0))).rejects.toThrow('expired')
    subscribePush.mockRejectedValueOnce(failure)
    await expect(subscribe(aliceOnCodex, target, alice)).rejects.toBe(failure)
    expect(reportEnd).not.toHaveBeenCalled()
    await subscribe(aliceOnCodex, target, alice)
    expect(connections).toHaveLength(1)
  })
})

describe('今ある購読', () => {
  it('本人の購読だけを、いつ始まり、認証がいつまで続くかと一緒に答える', async () => {
    const { subscribe, unsubscribe, subscriptionsOf } = setUp()
    const viewed = { name: 'todo.viewed' }
    await subscribe(aliceOnCodex, target, alice)
    await subscribe(aliceOnCodex, viewed, undefined)
    await subscribe(bobOnCodex, target, alice)
    const createdAt = new Date(now)
    expect(await subscriptionsOf(aliceOnCodex, alice)).toEqual([
      { ...target, delivery: 'push', createdAt, expiresAt: new Date('2026-01-01T01:00:00Z') },
      { ...viewed, delivery: 'push', createdAt, expiresAt: null },
    ])
    vi.setSystemTime(now + 60_000)
    await subscribe(aliceOnCodex, target, signedInFor(2)) // 更新しても、始まりは変わらない。
    await unsubscribe(aliceOnCodex, viewed, alice)
    expect(await subscriptionsOf(aliceOnCodex, alice)).toEqual([
      { ...target, delivery: 'push', createdAt, expiresAt: new Date('2026-01-01T02:00:00Z') },
    ])
  })

  it('同じ人の同じ購読でも、届け先が違えば、答えも解除も別々', async () => {
    const { subscribe, unsubscribe, subscriptionsOf, connections } = setUp()
    const aliceAnywhere = { principal: 'alice' }
    await subscribe(aliceOnCodex, target, alice)
    await subscribe(aliceAnywhere, target, alice)
    expect(connections).toHaveLength(2)
    expect(await subscriptionsOf(aliceOnCodex, alice)).toHaveLength(1)
    await unsubscribe(aliceOnCodex, target, alice)
    expect(await subscriptionsOf(aliceOnCodex, alice)).toEqual([])
    expect(await subscriptionsOf(aliceAnywhere, alice)).toMatchObject([target])
  })

  it('認証が切れた購読は、もう届かないので、答えに入れない', async () => {
    const { subscribe, subscriptionsOf } = setUp()
    await subscribe(aliceOnCodex, target, alice)
    vi.setSystemTime(now + 3600_000)
    expect(await subscriptionsOf(aliceOnCodex, alice)).toEqual([])
  })
})
